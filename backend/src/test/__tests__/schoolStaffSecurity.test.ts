import { createHash } from "node:crypto";
import request from "supertest";
import { todayInNepalBS } from "../../modules/fees/payments/feeReceiptDate.service";
import {
  app, fixturePrisma, authHeader, cleanDatabase, createTestFeeCategory, createTestUser,
  disconnectDatabase, loginAs, seedSchoolContext,
} from "../helpers";

const date = todayInNepalBS();

async function seedDemoSchool(code: string, amount: number) {
  const context = await seedSchoolContext({
    schoolCode: code, schoolName: `Demo School ${code}`, studentName: `Student ${code}`,
    yearBS: date.slice(0, 4),
  });
  const accountant = await createTestUser(context.school.id, "ACCOUNTANT");
  const accountantAuth = authHeader((await loginAs(accountant.email)).token);
  const adminAuth = authHeader((await loginAs(context.admin.email)).token);
  const post = async (path: string, data: object) =>
    (await request(app).post(path).set("Authorization", accountantAuth).send(data).expect(201)).body.data;

  const tuition = await createTestFeeCategory(context.school.id, { name: "Tuition" });
  await fixturePrisma.feeStructure.create({
    data: { gradeId: context.grade.id, academicYearId: context.year.id, feeCategoryId: tuition.id, amount },
  });
  const payment = {
    studentId: context.student.id, academicYearId: context.year.id, paymentDate: date, paymentMethod: "BANK",
    items: [{ feeCategoryId: tuition.id, amount, paidMonth: "Baisakh" }],
  };
  const receipt = await post("/fees/payments/bulk", payment);
  const statement = {
    feeReceiptNumber: receipt.receiptNumber, statementDate: date, statementReference: `Deposit ${code}`,
    amount: amount.toFixed(2),
  };
  const bankMatch = await post("/accounting/bank-reconciliation", statement);
  const stockGroup = await post("/inventory/groups", { name: `Supplies ${code}` });
  const admission = await post("/admissions", {
    studentName: `Applicant ${code}`, applyingForGradeId: context.grade.id,
    academicYearId: context.year.id, appliedDate: date,
  });
  const ledger = await post("/accounting/ledgers", {
    code: "1199", name: `Other bank ${code}`, group: "BANK_ACCOUNTS",
  });
  return { ...context, accountant, accountantAuth, adminAuth, payment, receipt, statement, bankMatch, stockGroup, admission, ledger, amount };
}

let schoolA: Awaited<ReturnType<typeof seedDemoSchool>>;
let schoolB: typeof schoolA;

beforeAll(async () => {
  await cleanDatabase();
  schoolA = await seedDemoSchool("DEVA", 1250.67);
  schoolB = await seedDemoSchool("DEVB", 876.54);
});

afterAll(async () => {
  await cleanDatabase();
  await disconnectDatabase();
});

it("keeps populated school data separate for both accountants and admins", async () => {
  for (const [own, other] of [[schoolA, schoolB], [schoolB, schoolA]]) {
    for (const authorization of [own.accountantAuth, own.adminAuth]) {
      const get = (path: string) => request(app).get(path).set("Authorization", authorization);
      expect((await get("/students").expect(200)).body.data.map(student => student.id)).toEqual([own.student.id]);
      await get(`/students/${other.student.id}`).expect(404);
      await get(`/fees/student-ledger/${other.student.id}`).query({ academicYearId: own.year.id }).expect(404);

      expect((await get("/admissions").expect(200)).body.data.map(application => application.id)).toEqual([own.admission.id]);
      await get(`/admissions/${other.admission.id}`).expect(404);

      const receipt = (await get(`/fees/receipt/${own.receipt.receiptNumber}`).expect(200)).body.data;
      expect(receipt).toMatchObject({ student: { name: own.student.name }, totalAmount: own.amount });
      await get(`/fees/receipt/${other.receipt.receiptNumber}`).expect(404);
      const dashboard = (await get("/accountant-reports/dashboard-collections").expect(200)).body.data;
      expect(dashboard.current).toEqual({ amount: own.amount, receipts: 1 });
      const cashBook = (await get("/accountant-reports/daily-cashbook").query({ date, allYears: true })
        .expect(200)).body.data;
      expect(cashBook).toMatchObject({ grandTotal: own.amount, totalReceipts: 1 });
      expect(cashBook.receipts.map(entry => entry.receiptNumber)).toEqual([own.receipt.receiptNumber]);

      const vouchers = (await get("/accounting/day-book").query({ date }).expect(200)).body.data.vouchers;
      expect(vouchers.map(voucher => voucher.feeReceiptNumber)).toEqual([own.receipt.receiptNumber]);
      await get("/accounting/ledger-statement").query({ date, ledgerId: other.ledger.id }).expect(404);
      const matches = (await get("/accounting/bank-reconciliation").expect(200)).body.data;
      expect(matches.map(match => match.id)).toEqual([own.bankMatch.id]);
      const statements = (await get("/accounting/financial-statements").query({ from: date, to: date })
        .expect(200)).body.data;
      expect(statements.balanceSheet).toMatchObject({ totalAssets: own.amount.toFixed(2), difference: "0.00" });

      const catalog = (await get("/inventory/catalog").expect(200)).body.data;
      expect(catalog.groups.map(group => group.id)).toEqual([own.stockGroup.id]);
    }

    const post = (path: string, data: object) =>
      request(app).post(path).set("Authorization", own.accountantAuth).send(data);
    await post("/fees/payments/bulk", other.payment).expect(404);
    await post("/accounting/bank-reconciliation", other.statement).expect(404);
  }
});

it("lets accountants handle finance and admissions while admins can review finance and manage staff", async () => {
  const post = (path: string, data: object) =>
    request(app).post(path).set("Authorization", schoolA.adminAuth).send(data);
  await post("/fees/payments/bulk", schoolA.payment).expect(403);
  await post("/fees/overrides", {}).expect(403);
  await post("/accounting/journals", {}).expect(403);
  await post("/accounting/bank-reconciliation", schoolA.statement).expect(403);
  await post("/inventory/groups", { name: "Admin group" }).expect(403);
  await post("/admissions", {
    studentName: "Second applicant", applyingForGradeId: schoolA.grade.id,
    academicYearId: schoolA.year.id, appliedDate: date,
  }).expect(201);

  const staff = (await request(app).get("/staff").set("Authorization", schoolA.adminAuth).expect(200)).body.data;
  expect(staff.map(user => user.id)).toEqual([schoolA.accountant.id]);
  await request(app).get("/staff").set("Authorization", schoolA.accountantAuth).expect(403);
  await request(app).get("/super-admin/schools").set("Authorization", schoolA.adminAuth).expect(403);
});

it("rejects expired access and refresh credentials while another valid session keeps working", async () => {
  const login = await loginAs(schoolA.admin.email);
  const clock = jest.spyOn(Date, "now").mockReturnValue(Date.now() + 16 * 60_000);
  try {
    await request(app).get("/fees/payments").set("Authorization", authHeader(login.token)).expect(401);
    await request(app).get("/fees/payments").set("Cookie", `zs_access_token=${login.token}`).expect(401);
  } finally {
    clock.mockRestore();
  }

  const proof = await loginAs(schoolA.admin.email);
  const tokenHash = createHash("sha256").update(login.refreshToken!).digest("hex");
  await fixturePrisma.refreshToken.update({ where: { tokenHash }, data: { expiresAt: new Date(0) } });
  await request(app).post("/auth/refresh").send({ refreshToken: login.refreshToken }).expect(401);
  await request(app).post("/auth/refresh").send({ refreshToken: proof.refreshToken }).expect(200);
});

it("revokes all issued credentials for the account on sign-out and permits a fresh sign-in", async () => {
  const session = await loginAs(schoolA.accountant.email);
  const rotated = (await request(app).post("/auth/refresh").send({ refreshToken: session.refreshToken }).expect(200)).body.data;
  const browser = request.agent(app);
  await browser.post("/auth/login").send({ email: schoolA.accountant.email, password: "Test@123" }).expect(200);
  await browser.get("/accounting/journals").expect(200);
  await browser.post("/auth/logout").expect(200);
  await browser.get("/accounting/journals").expect(401);

  for (const access of [schoolA.accountantAuth, authHeader(session.token), authHeader(rotated.token)]) {
    await request(app).get("/accounting/journals").set("Authorization", access).expect(401);
  }
  for (const refreshToken of [session.refreshToken, rotated.refreshToken]) {
    await request(app).post("/auth/refresh").send({ refreshToken }).expect(401);
  }
  await request(app).get("/accounting/journals").set("Authorization", schoolA.adminAuth).expect(200);
  await request(app).get("/accounting/journals").set("Authorization", schoolB.accountantAuth).expect(200);
  const fresh = await loginAs(schoolA.accountant.email);
  await request(app).get("/accounting/journals").set("Authorization", authHeader(fresh.token)).expect(200);
});

it("only toggles accountants in the caller's school and preserves the response shape", async () => {
  const accountant = await createTestUser(schoolA.school.id, "ACCOUNTANT");
  const accountantAuth = authHeader((await loginAs(accountant.email)).token);
  const toggle = (id: string, auth: string) =>
    request(app).put("/staff/" + id + "/toggle").set("Authorization", auth);

  await toggle(accountant.id, schoolB.adminAuth).expect(404, { error: "Staff member not found" });
  await toggle(schoolA.admin.id, schoolA.adminAuth).expect(404, { error: "Staff member not found" });
  await toggle(accountant.id, accountantAuth).expect(403);
  await request(app).put("/staff/" + accountant.id + "/reset-password").set("Authorization", schoolB.adminAuth)
    .send({ password: "Changed@123" }).expect(404, { error: "Staff member not found" });

  const staff = { id: accountant.id, email: accountant.email, role: "ACCOUNTANT" };
  await toggle(accountant.id, schoolA.adminAuth).expect(200, { data: { ...staff, isActive: false } });
  await toggle(accountant.id, schoolA.adminAuth).expect(200, { data: { ...staff, isActive: true } });
  await loginAs(accountant.email);
});
