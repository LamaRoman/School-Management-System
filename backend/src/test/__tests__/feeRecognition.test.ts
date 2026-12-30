import { runAutomaticFeeRecognition } from "../../modules/fees/accounting/autoFeeRecognition.service";
import request from "supertest";
import * as receiptCalendar from "../../modules/fees/payments/feeReceiptDate.service";
import {
  app, fixturePrisma, authHeader, cleanDatabase, createTestFeeCategory, createTestUser,
  disconnectDatabase, loginAs, seedSchoolContext,
} from "../helpers";

beforeAll(cleanDatabase);
afterAll(async () => {
  await cleanDatabase();
  await disconnectDatabase();
});
afterEach(() => jest.restoreAllMocks());

it("recognizes a Jestha advance for Kartik in Mangsir, and for Mangsir in Poush, once per fee", async () => {
  const clock = jest.spyOn(receiptCalendar, "todayInNepalBS").mockReturnValue("2083/08/26");
  const demo = await seedSchoolContext({ schoolCode: "FRD", yearBS: "2083", adminEmail: "admin@fee-recognition.test" });
  const other = await seedSchoolContext({ schoolCode: "FRX", yearBS: "2083", adminEmail: "other@fee-recognition.test" });
  await createTestUser(demo.school.id, "ACCOUNTANT", { email: "accountant@fee-recognition.test" });
  const auth = authHeader((await loginAs("accountant@fee-recognition.test")).token);
  const admin = authHeader((await loginAs("admin@fee-recognition.test")).token);
  const tuition = await createTestFeeCategory(demo.school.id, { name: "Tuition Fee" });
  const food = await createTestFeeCategory(demo.school.id, { name: "Food Fee" });
  const academicYearId = demo.year.id;
  const studentId = demo.student.id;
  await fixturePrisma.feeStructure.createMany({ data: [
    { gradeId: demo.grade.id, academicYearId, feeCategoryId: tuition.id, amount: 1080, frequency: "MONTHLY" },
    { gradeId: demo.grade.id, academicYearId, feeCategoryId: food.id, amount: 70.25, frequency: "MONTHLY" },
  ] });

  const get = async (url: string, query: object = {}, token = auth) =>
    (await request(app).get(url).query(query).set("Authorization", token).expect(200)).body.data;
  const endpoint = "/accounting/fee-recognition";
  const preview = (month: string) => get(endpoint, { academicYearId, month });
  const post = (month: string, fingerprint: string, token = auth) => request(app).post(endpoint)
    .set("Authorization", token).send({ academicYearId, month, fingerprint });
  const receiptDate = "2083/02/18";
  const paid = await request(app).post("/fees/payments/bulk").set("Authorization", auth).send({
    academicYearId, studentId, paymentDate: receiptDate, paymentMethod: "BANK", receivedFrom: "  Sita Rai  ",
    items: ["Kartik", "Mangsir"].flatMap(paidMonth => [
      { feeCategoryId: tuition.id, paidMonth, amount: 1080 },
      { feeCategoryId: food.id, paidMonth, amount: 70.25 },
    ]),
  }).expect(201);
  const { receiptNumber } = paid.body.data;
  const [originalReceipt, originalCashBook, kartik, mangsir, originalClearing] = await Promise.all([
    get(`/fees/receipt/${receiptNumber}`),
    get("/accountant-reports/daily-cashbook", { academicYearId, date: receiptDate }),
    preview("Kartik"),
    preview("Mangsir"),
    get("/accounting/fee-clearing", { date: receiptDate }),
  ]);
  expect(originalReceipt).toMatchObject({
    paymentDate: receiptDate, receivedFrom: "Sita Rai", totalAmount: 2300.50, advanceMonths: expect.arrayContaining(["Kartik", "Mangsir"]), feeTiming: "ADVANCE",
  });
  const journalList = await get("/accounting/journals");
  const receiptParties = { studentName: demo.student.name, receivedFrom: "Sita Rai" };
  expect(journalList.journals).toContainEqual(expect.objectContaining({
    feeReceiptNumber: receiptNumber, feeTiming: "ADVANCE", receiptParties,
  }));
  const combined=await get("/accounting/day-book/register",{from:receiptDate,to:receiptDate,kind:"RECEIPT",search:receiptNumber});
  expect(combined.vouchers).toContainEqual(expect.objectContaining({
    feeReceiptNumber:receiptNumber,feeTiming:"ADVANCE",receiptParties,amount:"2300.50",
    lines:expect.any(Array),
  }));

  expect(originalCashBook).toMatchObject({ grandTotal: 2300.50, totalReceipts: 1 });
  expect(originalClearing).toMatchObject({
    total: "2300.50", otherEntries: "0.00", pages: 1, rows: [
      { receiptNumber, student: demo.student.name, receivedFrom: "Sita Rai", paidMonth: "Kartik", yearBS: "2083", paymentMethod: "BANK", advance: true, amount: "1150.25" },
      { receiptNumber, student: demo.student.name, receivedFrom: "Sita Rai", paidMonth: "Mangsir", yearBS: "2083", paymentMethod: "BANK", advance: true, amount: "1150.25" },
    ],
  });
  const otherAuth = authHeader((await loginAs("other@fee-recognition.test")).token);
  expect(await get("/accounting/fee-clearing", { date: receiptDate }, otherAuth))
    .toEqual({ total: "0.00", otherEntries: "0.00", pages: 0, rows: [] });

  expect(kartik).toMatchObject({
    closed: true, total: "1150.25", recognized: "0.00", receiptNumbers: [receiptNumber],
    receiptParties: { [receiptNumber]: { ...receiptParties, paymentDate: receiptDate } },
  });
  expect(mangsir).toMatchObject({ closed: false, total: "1150.25", recognized: "0.00" });
  await post("Mangsir", mangsir.fingerprint).expect(409);
  await post("Kartik", kartik.fingerprint, admin).expect(403);
  await request(app).get(endpoint).set("Authorization", auth).query({ academicYearId: other.year.id, month: "Kartik" }).expect(404);

  await post("Kartik", kartik.fingerprint).expect(409);
  const run = () => runAutomaticFeeRecognition({config:{enabled:true},scope:{schoolId:demo.school.id}});
  const sweeps = await Promise.all([run(),run()]);
  expect(sweeps.reduce((n,r)=>n+r.posted,0)).toBe(1);
  const recognized = await fixturePrisma.accountingJournal.findFirstOrThrow({where:{schoolId:demo.school.id,kind:"JOURNAL",postingDate:kartik.periodEnd},include:{lines:{include:{ledger:true}}}});
  const recognizedLines=recognized.lines.map(l=>({...l,debit:l.debit.toString(),credit:l.credit.toString()}));
  expect(recognized).toMatchObject({ kind: "JOURNAL", feeReceiptNumber: null, postingDate: kartik.periodEnd });
  expect(recognized.lines).toHaveLength(3);
  expect(recognizedLines).toEqual(expect.arrayContaining([
    expect.objectContaining({ ledger: expect.objectContaining({ name: "School Fee Receipts Clearing" }), debit: "1150.25" }),
    expect.objectContaining({ ledger: expect.objectContaining({ name: "Tuition Fee Income" }), credit: "1080" }),
    expect.objectContaining({ ledger: expect.objectContaining({ name: "Food Fee Income" }), credit: "70.25" }),
  ]));
  const updatedKartik = await preview("Kartik");
  expect(updatedKartik).toMatchObject({
    total: "0.00", recognized: "1150.25", vouchers: [{ number: recognized.number, receipts: [receiptNumber] }],
    receiptParties: { [receiptNumber]: { ...receiptParties, paymentDate: receiptDate } },
  });
  await post("Kartik", updatedKartik.fingerprint).expect(409);

  const range = { from: receiptDate, to: "2083/08/26" };
  const [statements, cashFlow, ledger, reprint, newCashBook] = await Promise.all([
    get("/accounting/financial-statements", range),
    get("/accounting/cash-flow", range),
    get(`/fees/student-ledger/${studentId}`, { academicYearId }),
    get(`/fees/receipt/${receiptNumber}`),
    get("/accountant-reports/daily-cashbook", { academicYearId, date: receiptDate }),
  ]);
  expect(statements.profitAndLoss.totalIncome).toBe("1150.25");
  expect(statements.balanceSheet).toMatchObject({ totalAssets: "2300.50", totalLiabilities: "1150.25", difference: "0.00" });
  expect(cashFlow.closingBalance).toBe("2300.50");
  expect(ledger.monthGrid.slice(6, 8)).toMatchObject([
    { month: "Kartik", totalPaid: 1150.25, status: "PAID" },
    { month: "Mangsir", totalPaid: 1150.25, status: "PAID" },
  ]);
  expect(reprint).toEqual(originalReceipt);
  expect(newCashBook).toEqual(originalCashBook);
  expect(await get("/accounting/fee-clearing", { date: receiptDate })).toEqual(originalClearing);
  expect(await get("/accounting/fee-clearing", { date: range.to })).toMatchObject({
    total: "1150.25", otherEntries: "0.00", rows: [{ receiptNumber, receivedFrom: "Sita Rai", paidMonth: "Mangsir", amount: "1150.25" }],
  });


  clock.mockReturnValue("2083/09/01");
  const closedMangsir = await preview("Mangsir");
  expect(closedMangsir).toMatchObject({ closed: true, total: "1150.25" });
  await post("Mangsir", closedMangsir.fingerprint).expect(409);
  expect((await run()).posted).toBe(1);
  const end = { from: receiptDate, to: "2083/09/01" };
  const both = await get("/accounting/financial-statements", end);
  expect(both.profitAndLoss.totalIncome).toBe("2300.50");
  expect(both.balanceSheet).toMatchObject({ totalAssets: "2300.50", totalLiabilities: "0.00", difference: "0.00" });

  const foodPayment = await fixturePrisma.feePayment.findFirstOrThrow({
    where: { academicYearId, receiptNumber, paidMonth: "Mangsir", feeCategoryId: food.id },
  });
  await request(app).delete(`/fees/payments/${foodPayment.id}`).set("Authorization", auth).send({ reason: "Synthetic correction test" }).expect(200);
  const afterCorrection = await get("/accounting/financial-statements", end);
  expect(afterCorrection.profitAndLoss.totalIncome).toBe("2230.25");
  expect(afterCorrection.balanceSheet).toMatchObject({ totalAssets: "2230.25", totalLiabilities: "0.00", difference: "0.00" });
  expect((await get(`/fees/receipt/${receiptNumber}`)).corrections).toMatchObject([{ amount: 70.25, paidMonth: "Mangsir" }]);
  expect(await get("/accounting/fee-clearing", { date: end.to })).toEqual({ total: "0.00", otherEntries: "0.00", pages: 0, rows: [] });

});
