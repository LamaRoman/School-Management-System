import { randomUUID } from "node:crypto";
import request from "supertest";
import { todayInNepalBS } from "../../modules/fees/payments/feeReceiptDate.service";
import {
  app, fixturePrisma, authHeader, cleanDatabase, createTestFeeCategory, createTestUser,
  disconnectDatabase, loginAs, seedSchoolContext,
} from "../helpers";

const endpoint = "/accounting/bank-reconciliation";
const amount = "1250.67";
let school: Awaited<ReturnType<typeof seedSchoolContext>>;
let categoryId: string;
let accountant: string;
let admin: string;
let outsider: string;
let date: string;

beforeAll(async () => {
  await cleanDatabase();
  school = await seedSchoolContext({ schoolCode: "REC", adminEmail: "admin@reconciliation.test" });
  const foreign = await seedSchoolContext({ schoolCode: "OTH", adminEmail: "admin@other-reconciliation.test" });
  await createTestUser(school.school.id, "ACCOUNTANT", { email: "accountant@reconciliation.test" });
  await createTestUser(foreign.school.id, "ACCOUNTANT", { email: "accountant@other-reconciliation.test" });
  accountant = authHeader((await loginAs("accountant@reconciliation.test")).token);
  admin = authHeader((await loginAs("admin@reconciliation.test")).token);
  outsider = authHeader((await loginAs("accountant@other-reconciliation.test")).token);
  date = todayInNepalBS();
  categoryId = (await createTestFeeCategory(school.school.id, { name: "Tuition" })).id;
  await fixturePrisma.feeStructure.create({
    data: { gradeId: school.grade.id, academicYearId: school.year.id, feeCategoryId: categoryId, amount: Number(amount) },
  });
});

afterAll(async () => {
  await cleanDatabase();
  await disconnectDatabase();
});

async function pay(paidMonth: string, paymentMethod = "BANK") {
  const response = await request(app).post("/fees/payments/bulk").set("Authorization", accountant).send({
    studentId: school.student.id, academicYearId: school.year.id, paymentDate: date, paymentMethod, requestKey: randomUUID(),
    items: [{ feeCategoryId: categoryId, amount: Number(amount), paidMonth }],
  }).expect(201);
  return response.body.data.receiptNumber as string;
}

function match(body: object, auth = accountant) {
  return request(app).post(endpoint).set("Authorization", auth).send(body);
}

async function get(url: string, query = {}, auth = accountant) {
  const response = await request(app).get(url).query(query).set("Authorization", auth).expect(200);
  return response.body.data;
}

it("matches one existing bank deposit without changing the receipt, reported collections, journals, or Bank ledger", async () => {
  const feeReceiptNumber = await pay("Baisakh");
  const statementReference = "BANK-REC-125067";
  const payload = { feeReceiptNumber, statementDate: date, statementReference, amount };
  async function snapshot() {
    return Promise.all([
      get(`/fees/receipt/${feeReceiptNumber}`),
      get("/accountant-reports/daily-cashbook", { academicYearId: school.year.id, date }),
      get("/accountant-reports/dashboard-collections"),
      get("/accounting/day-book", { date }),
      get("/accounting/ledgers"),
    ]);
  }
  const before = await snapshot();
  expect(before[1]).toMatchObject({ grandTotal: 1250.67, totalReceipts: 1 });
  expect(before[2].current).toEqual({ amount: 1250.67, receipts: 1 });
  expect(before[3].vouchers).toHaveLength(1);
  expect(before[4]).toContainEqual(expect.objectContaining({ name: "Bank", balance: amount }));

  const retries = await Promise.all([match(payload), match(payload)]);
  expect(retries.map(response => response.status).sort()).toEqual([200, 201]);
  expect(retries[0].body.data).toEqual(retries[1].body.data);
  expect(await get(endpoint, {}, admin)).toEqual([expect.objectContaining({
    statementReference, amount, journal: { feeReceiptNumber, postingDate: date }, receiptCorrected: false,
  })]);
  expect(await snapshot()).toEqual(before);
  await match({ ...payload, statementReference: "BANK-SECOND-REF" }).expect(409);
  await match(payload, admin).expect(403);
  await match(payload, outsider).expect(404);
  expect(await get(endpoint, {}, outsider)).toEqual([]);

  const secondReceipt = await pay("Jestha");
  await match({ ...payload, feeReceiptNumber: secondReceipt }).expect(409);
  expect(await get(endpoint)).toHaveLength(1);

  const payment = await fixturePrisma.feePayment.findFirstOrThrow({ where: { academicYearId: school.year.id, receiptNumber: feeReceiptNumber } });
  await request(app).delete(`/fees/payments/${payment.id}`).set("Authorization", accountant).send({ reason: "Synthetic correction test" }).expect(200);
  expect(await get(endpoint)).toEqual([expect.objectContaining({ statementReference, receiptCorrected: true })]);
  expect(await get(`/fees/receipt/${feeReceiptNumber}`)).toMatchObject({ totalAmount: 1250.67 });
});

it("rejects a mismatched amount, a cash receipt, and a receipt corrected before matching", async () => {
  const feeReceiptNumber = await pay("Ashadh");
  const payload = { feeReceiptNumber, statementDate: date, statementReference: "BANK-CHECK-AMOUNT", amount };
  await match({ ...payload, amount: "1250.68" }).expect(409);
  await match({ ...payload, amount: "1250.675" }).expect(400);
  await match({ ...payload, amount: "0" }).expect(400);
  const cashReceipt = await pay("Shrawan", "CASH");
  await match({ ...payload, feeReceiptNumber: cashReceipt }).expect(409);

  const payment = await fixturePrisma.feePayment.findFirstOrThrow({ where: { academicYearId: school.year.id, receiptNumber: feeReceiptNumber } });
  await request(app).delete(`/fees/payments/${payment.id}`).set("Authorization", accountant).send({ reason: "Synthetic correction test" }).expect(200);
  await match(payload).expect(409);
  expect(await get(endpoint)).not.toContainEqual(expect.objectContaining({ statementReference: payload.statementReference }));
});
