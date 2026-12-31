/**
 * Fee Integration Tests
 *
 * Tests fee category CRUD, fee structure assignment, bulk payments,
 * receipt generation, multi-tenancy isolation, and input validation.
 */

import request from "supertest";
import { randomUUID } from "node:crypto";
import { addDaysBS } from "../../modules/calendar/bsRange.service";
import { todayInNepalBS } from "../../modules/fees/payments/feeReceiptDate.service";
import {
  app,
  fixturePrisma,
  cleanDatabase,
  disconnectDatabase,
  seedSchoolContext,
  createTestSchool,
  createTestUser,
  createTestFeeCategory,
  loginAs,
  authHeader,
} from "../helpers";

// ─── Shared state ───────────────────────────────────────
let ctx: Awaited<ReturnType<typeof seedSchoolContext>>;
let adminToken: string;
let financeToken: string;

beforeAll(async () => {
  await cleanDatabase();
  ctx = await seedSchoolContext({
    schoolName: "Fee Test School",
    schoolCode: "FTS",
    yearBS: "2081",
    gradeName: "Grade I",
    sectionName: "A",
    studentName: "Ram Bahadur",
    adminEmail: "admin@feetest.com",
    adminPassword: "Test@123",
  });
  const loginResult = await loginAs("admin@feetest.com");
  adminToken = loginResult.token;
  await createTestUser(ctx.school.id, "ACCOUNTANT", { email: "finance@feetest.com" });
  financeToken = (await loginAs("finance@feetest.com")).token;
});

afterAll(async () => {
  await cleanDatabase();
  await disconnectDatabase();
});

// ─── FEE CATEGORIES ─────────────────────────────────────────────────────────────

describe("Fee Categories CRUD", () => {
  let categoryId: string;

  it("should create a fee category", async () => {
    const res = await request(app)
      .post("/fees/categories")
      .set("Authorization", authHeader(financeToken))
      .send({ name: "Monthly Tuition", description: "Monthly school fees" })
      .expect(201);

    expect(res.body.data.name).toBe("Monthly Tuition");
    expect(res.body.data.schoolId).toBe(ctx.school.id);
    categoryId = res.body.data.id;
  });

  it("should list fee categories for the school", async () => {
    const res = await request(app)
      .get("/fees/categories")
      .set("Authorization", authHeader(financeToken))
      .expect(200);

    expect(Array.isArray(res.body.data)).toBe(true);
    expect(res.body.data.length).toBeGreaterThanOrEqual(1);
    expect(res.body.data.some((c: any) => c.name === "Monthly Tuition")).toBe(true);
  });

  it("should update a fee category", async () => {
    const res = await request(app)
      .put(`/fees/categories/${categoryId}`)
      .set("Authorization", authHeader(financeToken))
      .send({ name: "Monthly Tuition Fee" })
      .expect(200);

    expect(res.body.data.name).toBe("Monthly Tuition Fee");
  });

  it("should soft-delete (deactivate) a fee category", async () => {
    const res = await request(app)
      .delete(`/fees/categories/${categoryId}`)
      .set("Authorization", authHeader(financeToken))
      .expect(200);

    expect(res.body.data.message).toMatch(/deactivated/i);

    // Category should no longer appear in active list
    const listRes = await request(app)
      .get("/fees/categories")
      .set("Authorization", authHeader(financeToken))
      .expect(200);

    expect(listRes.body.data.some((c: any) => c.id === categoryId)).toBe(false);
  });

  it("should reject category creation with empty name", async () => {
    await request(app)
      .post("/fees/categories")
      .set("Authorization", authHeader(financeToken))
      .send({ name: "" })
      .expect(400);
  });
});

// ─── FEE STRUCTURE ──────────────────────────────────────────────────────────────

describe("Fee Structure", () => {
  let structureCategoryId: string;

  beforeAll(async () => {
    const cat = await createTestFeeCategory(ctx.school.id, { name: "Structure Test Fee" });
    structureCategoryId = cat.id;
  });

  it("should create fee structures via bulk endpoint", async () => {
    const res = await request(app)
      .post("/fees/structure/bulk")
      .set("Authorization", authHeader(financeToken))
      .send({
        academicYearId: ctx.year.id,
        gradeId: ctx.grade.id,
        entries: [
          {
            feeCategoryId: structureCategoryId,
            amount: 2500,
            frequency: "MONTHLY",
          },
        ],
      })
      .expect(201);

    expect(res.body.data.message).toMatch(/1 fee structure/i);
  });

  it("should list fee structures filtered by academic year", async () => {
    const res = await request(app)
      .get("/fees/structure")
      .query({ academicYearId: ctx.year.id })
      .set("Authorization", authHeader(financeToken))
      .expect(200);

    expect(Array.isArray(res.body.data)).toBe(true);
    expect(res.body.data.length).toBeGreaterThanOrEqual(1);
  });

  it("should reject amount exceeding 500,000", async () => {
    const bigCat = await createTestFeeCategory(ctx.school.id, { name: "Too Expensive" });

    await request(app)
      .post("/fees/structure/bulk")
      .set("Authorization", authHeader(financeToken))
      .send({
        academicYearId: ctx.year.id,
        gradeId: ctx.grade.id,
        entries: [
          {
            feeCategoryId: bigCat.id,
            amount: 600_000,
            frequency: "MONTHLY",
          },
        ],
      })
      .expect(400);
  });

  it.each([
    { path: "/fees/structure", field: "examTypeId", bulk: false },
    { path: "/fees/structure/bulk", field: "entries.0.examTypeId", bulk: true },
  ])("rejects an exam ID on a monthly fee at $path", async ({ path, field, bulk }) => {
    const academicYearId = ctx.year.id;
    const exam = await fixturePrisma.examType.create({ data: { academicYearId, name: field } });
    const scope = { academicYearId, gradeId: ctx.grade.id };
    const entry = { feeCategoryId: structureCategoryId, amount: 2500, frequency: "MONTHLY", examTypeId: exam.id };

    const res = await request(app)
      .post(path)
      .set("Authorization", authHeader(financeToken))
      .send(bulk ? { ...scope, entries: [entry] } : { ...scope, ...entry })
      .expect(400);

    expect(res.body.details).toContainEqual({
      field,
      message: "Only per-exam fees can specify an exam",
    });
  });
});

// ─── BULK PAYMENTS ──────────────────────────────────────────────────────────────

describe("Bulk Payments + Receipts", () => {
  let paymentCategoryId: string;

  beforeAll(async () => {
    const cat = await createTestFeeCategory(ctx.school.id, { name: "Payment Test Fee" });
    paymentCategoryId = cat.id;
    await fixturePrisma.feeStructure.create({
      data: { academicYearId: ctx.year.id, gradeId: ctx.grade.id, feeCategoryId: cat.id, amount: 2500, frequency: "MONTHLY" },
    });
  });

  it("preserves an issued notice across payment and links the receipt to the original reference", async () => {
    const issue = () => request(app).post("/fees/notices").set("Authorization", authHeader(financeToken))
      .send({ studentId: ctx.student.id, academicYearId: ctx.year.id, month: "Baisakh" }).expect(200);
    const [first, retry] = await Promise.all([issue(), issue()]);
    expect(first.body.data.reference).toMatch(/^FN-.+-01-000001$/);
    expect(retry.body.data).toEqual(first.body.data);
    const noticeReference = first.body.data.reference;
    const res = await request(app)
      .post("/fees/payments/bulk")
      .set("Authorization", authHeader(financeToken))
      .send({
        studentId: ctx.student.id,
        academicYearId: ctx.year.id,
        paymentDate: "2081/01/15",
        paymentMethod: "CASH", noticeReference, externalReceipt: "SHOP-42",
        items: [
          { feeCategoryId: paymentCategoryId, amount: 2500, paidMonth: "Baisakh" },
        ],
      })
      .expect(201);

    expect(res.body.data.receiptNumber).toMatch(/^RCP-FTS-/);
    expect(res.body.data.totalAmount).toBe(2500);
    expect((await issue()).body.data).toEqual(first.body.data);
    const linked = await fixturePrisma.feePayment.findFirstOrThrow({
      where: { receiptNumber: res.body.data.receiptNumber }, include: { notice: true },
    });
    expect(linked.notice.reference).toBe(noticeReference);
    expect(linked.externalReceipt).toBe("SHOP-42");
    const external = await request(app).get("/fees/receipt/" + linked.receiptNumber)
      .set("Authorization", authHeader(financeToken)).expect(200);
    expect(external.body.data).toMatchObject({ printAllowed: false, externalReceipt: "SHOP-42" });
    for (const search of [noticeReference, "SHOP-42"]) {
      const receipts = await request(app).get("/accountant-reports/payment-history")
        .set("Authorization", authHeader(financeToken)).query({ dashboard: "true", search }).expect(200);
      expect(receipts.body.data.payments).toContainEqual(expect.objectContaining({
        receiptNumber: linked.receiptNumber, externalReceipt: "SHOP-42", noticeReference, noticeVersion: 1,
      }));
    }
    const history = await request(app).get("/fees/notices").set("Authorization", authHeader(financeToken))
      .query({ studentId: ctx.student.id, academicYearId: ctx.year.id, reference: noticeReference }).expect(200);
    expect(history.body.data[0].remaining).toBe(first.body.data.grandTotal - 2500);
    const bulk = await request(app).post("/fees/notices").set("Authorization", authHeader(financeToken))
      .send({ sectionId: ctx.section.id, academicYearId: ctx.year.id, month: "Baisakh" }).expect(200);
    expect(bulk.body.data).toContainEqual(first.body.data);
  });

  it("should generate unique receipt numbers for each payment", async () => {
    const res1 = await request(app)
      .post("/fees/payments/bulk")
      .set("Authorization", authHeader(financeToken))
      .send({
        studentId: ctx.student.id,
        academicYearId: ctx.year.id,
        paymentDate: "2081/02/15",
        items: [{ feeCategoryId: paymentCategoryId, amount: 2500, paidMonth: "Jestha" }],
      })
      .expect(201);

    const res2 = await request(app)
      .post("/fees/payments/bulk")
      .set("Authorization", authHeader(financeToken))
      .send({
        studentId: ctx.student.id,
        academicYearId: ctx.year.id,
        paymentDate: "2081/03/15",
        items: [{ feeCategoryId: paymentCategoryId, amount: 2500, paidMonth: "Ashadh" }],
      })
      .expect(201);

    expect(res1.body.data.receiptNumber).not.toBe(res2.body.data.receiptNumber);
  });

  it("should accept multiple items in a single bulk payment", async () => {
    const cat2 = await createTestFeeCategory(ctx.school.id, { name: "Transport Fee" });
    await fixturePrisma.feeStructure.create({
      data: { academicYearId: ctx.year.id, gradeId: ctx.grade.id, feeCategoryId: cat2.id, amount: 1500, frequency: "MONTHLY" },
    });

    const res = await request(app)
      .post("/fees/payments/bulk")
      .set("Authorization", authHeader(financeToken))
      .send({
        studentId: ctx.student.id,
        academicYearId: ctx.year.id,
        paymentDate: "2081/04/15",
        items: [
          { feeCategoryId: paymentCategoryId, amount: 2500, paidMonth: "Shrawan" },
          { feeCategoryId: cat2.id, amount: 1500, paidMonth: "Shrawan" },
        ],
      })
      .expect(201);

    expect(res.body.data.totalAmount).toBe(4000);
    expect(res.body.data.receiptNumber).toBeDefined();
  });

  it("posts one balanced Receipt Voucher and counts a concurrent retry just once", async () => {
    const date = todayInNepalBS();
    const auth = authHeader(financeToken);
    const dashboard = () => request(app).get("/accountant-reports/dashboard-collections")
      .set("Authorization", auth).expect(200);
    const cashBook = () => request(app).get("/accountant-reports/daily-cashbook")
      .query({ date, academicYearId: ctx.year.id }).set("Authorization", auth).expect(200);
    const [before, cashBookBefore] = await Promise.all([dashboard(), cashBook()]);
    const payload = {
      studentId: ctx.student.id, academicYearId: ctx.year.id, paymentDate: date,
      paymentMethod: "BANK", requestKey: randomUUID(),
      items: [
        { feeCategoryId: paymentCategoryId, amount: 1000, paidMonth: "Magh" },
        { feeCategoryId: paymentCategoryId, amount: 1250, paidMonth: "Falgun" },
      ],
    };
    const post = (body: typeof payload) => request(app).post("/fees/payments/bulk").set("Authorization", auth).send(body);
    const results = await Promise.all([post(payload), post(payload)]);
    expect(results.map(result => result.status).sort()).toEqual([200, 201]);
    const { receiptNumber } = results[0].body.data;
    for (const result of results) {
      expect(result.body.data).toMatchObject({ receiptNumber, totalAmount: 2250 });
      expect(result.body.data).not.toHaveProperty("voucherNumber");
    }
    await post({ ...payload, paymentMethod: "CASH" }).expect(409);

    const [after, cashBookAfter, dayBook, receipt] = await Promise.all([
      dashboard(),
      cashBook(),
      request(app).get("/accounting/day-book").query({ date }).set("Authorization", auth).expect(200),
      request(app).get(`/fees/receipt/${receiptNumber}`).set("Authorization", auth).expect(200),
    ]);
    expect(after.body.data.current).toEqual({
      amount: before.body.data.current.amount + 2250,
      receipts: before.body.data.current.receipts + 1,
    });
    expect(cashBookAfter.body.data).toMatchObject({
      grandTotal: cashBookBefore.body.data.grandTotal + 2250,
      totalReceipts: cashBookBefore.body.data.totalReceipts + 1,
    });
    expect(receipt.body.data).toMatchObject({
      receiptNumber, totalAmount: 2250, items: expect.arrayContaining([
        { category: "Payment Test Fee", amount: 1000, paidMonth: "Magh" },
        { category: "Payment Test Fee", amount: 1250, paidMonth: "Falgun" },
      ]),
    });
    expect(receipt.body.data).not.toHaveProperty("voucherNumber");
    expect(cashBookAfter.body.data.receipts.filter((row: { receiptNumber: string }) => row.receiptNumber === receiptNumber))
      .toMatchObject([{ receiptNumber, total: 2250 }]);
    const feeVouchers = dayBook.body.data.vouchers.filter((voucher: { feeReceiptNumber: string }) => voucher.feeReceiptNumber === receiptNumber);
    expect(feeVouchers).toMatchObject([{
        feeReceiptNumber: receiptNumber, kind: "RECEIPT",
        lines: [
          { debit: "2250", credit: "0", ledger: { name: "Bank" } },
          { debit: "0", credit: "2250", ledger: { name: "School Fee Receipts Clearing" } },
        ],
      }]);

    const [feeVoucher] = feeVouchers;
    const bankStatement = await request(app).get("/accounting/ledger-statement")
      .query({ date, ledgerId: feeVoucher.lines[0].ledger.id }).set("Authorization", auth).expect(200);
    expect(bankStatement.body.data.entries).toContainEqual(expect.objectContaining({
      feeReceiptNumber: receiptNumber, number: feeVoucher.number, debit: "2250.00", credit: "0.00",
    }));

    const line = await fixturePrisma.feePayment.findFirstOrThrow({ where: { receiptNumber, paidMonth: "Magh" } });
    const otherLine = await fixturePrisma.feePayment.findFirstOrThrow({ where: { receiptNumber, paidMonth: "Falgun" } });
    expect(receipt.body.data.correctionOptions).toEqual(expect.arrayContaining([
      { paymentId: line.id, category: "Payment Test Fee", amount: 1000, paidMonth: "Magh" },
      { paymentId: otherLine.id, category: "Payment Test Fee", amount: 1250, paidMonth: "Falgun" },
    ]));
    const adminReceipt = await request(app).get(`/fees/receipt/${receiptNumber}`).set("Authorization", authHeader(adminToken)).expect(200);
    expect(adminReceipt.body.data.correctionOptions).toEqual([]);
    await request(app).delete(`/fees/payments/${line.id}`).set("Authorization", authHeader(adminToken)).send({ reason: "Forbidden attempt" }).expect(403);
    await request(app).delete(`/fees/payments/${line.id}`).expect(401);
    await request(app).delete(`/fees/payments/${line.id}`).set("Authorization", auth).expect(400);
    await request(app).delete(`/fees/payments/${line.id}`).set("Authorization", auth).send({ reason: "   " }).expect(400);
    await request(app).delete(`/fees/payments/${line.id}`).set("Authorization", auth).send({ reason: "Test", amount: 1 }).expect(400);
    expect((await fixturePrisma.feePayment.findUniqueOrThrow({ where: { id: line.id } })).deletedAt).toBeNull();

    const correct = () => request(app).delete(`/fees/payments/${line.id}`).set("Authorization", auth).send({ reason: "  Incorrect payment recorded  " });
    const corrections = await Promise.all([correct(), correct()]);
    expect(corrections.map(result => result.status).sort()).toEqual([200, 400]);
    const corrected = await fixturePrisma.feePayment.findUniqueOrThrow({ where: { id: line.id } });
    expect(corrected.deletedAt).not.toBeNull();
    expect((await fixturePrisma.feePayment.findUniqueOrThrow({ where: { id: otherLine.id } })).deletedAt).toBeNull();
    const audit = await fixturePrisma.auditLog.findMany({ where: { entityId: line.id, action: "PAYMENT_DELETED" } });
    expect(audit).toHaveLength(1);
    expect(audit[0].detail).toMatchObject({ reason: "Incorrect payment recorded", correctedByEmail: "finance@feetest.com", receiptNumber });
    const [correctedAccountant, correctedAdmin] = await Promise.all([
      request(app).get(`/fees/receipt/${receiptNumber}`).set("Authorization", auth).expect(200),
      request(app).get(`/fees/receipt/${receiptNumber}`).set("Authorization", authHeader(adminToken)).expect(200),
    ]);
    expect(correctedAccountant.body.data.correctionHistory).toMatchObject([{
      category: "Payment Test Fee", amount: 1000, paidMonth: "Magh", date: corrected.correctionDate,
      correctedAt: corrected.deletedAt!.toISOString(), correctedBy: "finance@feetest.com", reason: "Incorrect payment recorded",
    }]);
    expect(correctedAdmin.body.data.correctionHistory).toEqual(correctedAccountant.body.data.correctionHistory);
    expect(correctedAccountant.body.data.correctionOptions).toMatchObject([{paymentId: otherLine.id, amount: 1250}]);
    expect(correctedAdmin.body.data.correctionOptions).toEqual([]);
    expect(correctedAccountant.body.data.totalAmount).toBe(2250);

    const correction = await fixturePrisma.accountingJournal.findUniqueOrThrow({
      where: { schoolId_requestKey: { schoolId: ctx.school.id, requestKey: `school-fee-reversal:${line.id}` } },
      include: { lines: { include: { ledger: true } } },
    });
    expect(correction.lines.map(entry => [entry.ledger.name, entry.debit.toNumber(), entry.credit.toNumber()]))
      .toEqual(expect.arrayContaining([["Bank", 0, 1000], ["School Fee Receipts Clearing", 1000, 0]]));
  });

  it("rejects two separate requests to collect the same remaining balance", async () => {
    const auth = authHeader(financeToken);
    const payload = {
      studentId: ctx.student.id, academicYearId: ctx.year.id, paymentDate: todayInNepalBS(),
      items: [{ feeCategoryId: paymentCategoryId, amount: 2500, paidMonth: "Poush" }],
    };
    const attempts = await Promise.all([randomUUID(), randomUUID()].map(requestKey =>
      request(app).post("/fees/payments/bulk").set("Authorization", auth).send({ ...payload, requestKey })));
    expect(attempts.map(result => result.status).sort()).toEqual([201, 409]);
    expect(await fixturePrisma.feePayment.count({
      where: { studentId: ctx.student.id, feeCategoryId: paymentCategoryId, paidMonth: "Poush" },
    })).toBe(1);
  });

  it("requires confirmation before recording an identical partial payment with a new request key", async () => {
    const auth = authHeader(financeToken);
    const payload = {
      studentId: ctx.student.id, academicYearId: ctx.year.id, paymentDate: todayInNepalBS(),
      items: [{ feeCategoryId: paymentCategoryId, amount: 400, paidMonth: "Bhadra" }],
    };
    const post = (extra: Record<string, unknown>) => request(app).post("/fees/payments/bulk")
      .set("Authorization", auth).send({ ...payload, ...extra });

    const firstKey = randomUUID();
    const first = await post({ requestKey: firstKey }).expect(201);
    const receiptNumber = first.body.data.receiptNumber;
    await post({ requestKey: firstKey }).expect(200);

    const repeat = await post({ requestKey: randomUUID(), remarks: "Retry after refresh" }).expect(409);
    expect(repeat.body.matchingReceipt).toBe(receiptNumber);

    const confirmations = await Promise.all([randomUUID(), randomUUID()].map(requestKey =>
      post({ requestKey, confirmedRepeatOf: receiptNumber })));
    expect(confirmations.map(response => response.status).sort()).toEqual([201, 409]);
    const secondReceipt = confirmations.find(response => response.status === 201)!.body.data.receiptNumber;
    expect(confirmations.find(response => response.status === 409)!.body.matchingReceipt).toBe(secondReceipt);
    expect(secondReceipt).not.toBe(receiptNumber);
    expect(await fixturePrisma.feePayment.count({
      where: { studentId: ctx.student.id, feeCategoryId: paymentCategoryId, paidMonth: "Bhadra" },
    })).toBe(2);
  });

  it("rejects a reused external receipt reference even when the request key and allocations change", async () => {
    const post = (paidMonth: string, externalReceipt: string) => request(app).post("/fees/payments/bulk")
      .set("Authorization", authHeader(financeToken)).send({
        studentId: ctx.student.id, academicYearId: ctx.year.id, paymentDate: todayInNepalBS(),
        requestKey: randomUUID(), externalReceipt,
        items: [{ feeCategoryId: paymentCategoryId, amount: 400, paidMonth }],
      });

    const first = await post("Ashwin", "PARTIAL-001").expect(201);
    const duplicate = await post("Kartik", "PARTIAL-001").expect(409);
    expect(duplicate.body.error).toContain(first.body.data.receiptNumber);
    await post("Ashwin", "PARTIAL-002").expect(201);
  });

  it("uses the remaining amount for a partially paid advance month", async () => {
    const auth = authHeader(financeToken);
    await request(app).post("/fees/payments/bulk").set("Authorization", auth).send({
      studentId: ctx.student.id, academicYearId: ctx.year.id, paymentDate: todayInNepalBS(),
      items: [{ feeCategoryId: paymentCategoryId, amount: 2499.60, paidMonth: "Chaitra" }],
    }).expect(201);
    const invoice = await request(app).get(`/fees/invoice/${ctx.student.id}`).set("Authorization", auth)
      .query({ academicYearId: ctx.year.id, month: "Falgun" }).expect(200);
    expect(invoice.body.data.advanceItemsByMonth.Chaitra)
      .toContainEqual(expect.objectContaining({ feeCategoryId: paymentCategoryId, amount: 0.4 }));
  });

  it("should reject empty items array", async () => {
    await request(app)
      .post("/fees/payments/bulk")
      .set("Authorization", authHeader(financeToken))
      .send({
        studentId: ctx.student.id,
        academicYearId: ctx.year.id,
        paymentDate: "2081/05/15",
        items: [],
      })
      .expect(400);
  });

  it("should reject items array exceeding max(50)", async () => {
    const items = Array.from({ length: 51 }, (_, i) => ({
      feeCategoryId: paymentCategoryId,
      amount: 100,
      paidMonth: "Baisakh",
    }));

    await request(app)
      .post("/fees/payments/bulk")
      .set("Authorization", authHeader(financeToken))
      .send({
        studentId: ctx.student.id,
        academicYearId: ctx.year.id,
        paymentDate: "2081/05/15",
        items,
      })
      .expect(400);
  });

  it("should reject payment amount exceeding 500,000", async () => {
    await request(app)
      .post("/fees/payments/bulk")
      .set("Authorization", authHeader(financeToken))
      .send({
        studentId: ctx.student.id,
        academicYearId: ctx.year.id,
        paymentDate: "2081/05/15",
        items: [
          { feeCategoryId: paymentCategoryId, amount: 600_000, paidMonth: "Baisakh" },
        ],
      })
      .expect(400);
  });
});

// ─── PAYMENT LISTING + SOFT DELETE ──────────────────────────────────────────────

describe("Payment listing and soft delete", () => {
  it("should list payments for a student", async () => {
    const res = await request(app)
      .get("/fees/payments")
      .query({ studentId: ctx.student.id, academicYearId: ctx.year.id })
      .set("Authorization", authHeader(financeToken))
      .expect(200);

    expect(Array.isArray(res.body.data)).toBe(true);
    expect(res.body.data.length).toBeGreaterThanOrEqual(1);
  });

  it("should soft-delete a payment", async () => {
    // Find a payment to delete
    const payments = await fixturePrisma.feePayment.findMany({
      where: { studentId: ctx.student.id, deletedAt: null },
      take: 1,
    });
    expect(payments.length).toBeGreaterThan(0);

    const res = await request(app)
      .delete(`/fees/payments/${payments[0].id}`)
      .set("Authorization", authHeader(financeToken)).send({ reason: "Synthetic correction test" })
      .expect(200);

    expect(res.body.data.message).toMatch(/original receipt is preserved/i);

    // Verify it's marked as deleted in DB
    const deleted = await fixturePrisma.feePayment.findUnique({ where: { id: payments[0].id } });
    expect(deleted!.deletedAt).not.toBeNull();
  });
});

// ─── MULTI-TENANCY ISOLATION ────────────────────────────────────────────────────

describe("Multi-tenancy isolation", () => {
  let otherSchoolAccountantToken: string;
  let otherSchoolCategoryId: string;

  beforeAll(async () => {
    // Create a completely separate school
    const otherSchool = await createTestSchool({ name: "Other School", code: "OTH" });
    await createTestUser(otherSchool.id, "ACCOUNTANT", {
      email: "accountant@otherschool.com",
      password: "Test@123",
    });
    // Create a category in the other school
    const otherCat = await createTestFeeCategory(otherSchool.id, { name: "Other School Fee" });
    otherSchoolCategoryId = otherCat.id;

    const loginResult = await loginAs("accountant@otherschool.com");
    otherSchoolAccountantToken = loginResult.token;
  });

  it("scopes unfiltered payment lists to the authenticated school", async () => {
    const response = await request(app).get("/fees/payments")
      .set("Authorization", authHeader(otherSchoolAccountantToken)).expect(200);
    expect(response.body).toMatchObject({ data: [], total: 0 });
  });

  it("cannot load or correct a foreign school's receipt allocation", async () => {
    const payment = await fixturePrisma.feePayment.findFirstOrThrow({
      where: { academicYear: { schoolId: ctx.school.id }, deletedAt: null, receiptNumber: { not: null } },
    });
    const other = authHeader(otherSchoolAccountantToken);
    await request(app).get(`/fees/receipt/${payment.receiptNumber}`).set("Authorization", other).expect(404);
    await request(app).delete(`/fees/payments/${payment.id}`).set("Authorization", other).send({ reason: "Cross-school attempt" }).expect(404);
    expect((await fixturePrisma.feePayment.findUniqueOrThrow({ where: { id: payment.id } })).deletedAt).toBeNull();
  });

  it("should not see other school's fee categories", async () => {
    const res = await request(app)
      .get("/fees/categories")
      .set("Authorization", authHeader(financeToken))
      .expect(200);

    // Should not contain the other school's category
    const hasOtherCategory = res.body.data.some((c: any) => c.id === otherSchoolCategoryId);
    expect(hasOtherCategory).toBe(false);
  });

  it("should not be able to modify other school's category", async () => {
    // Try to update the first school's category using other school's accountant token
    const firstSchoolCategories = await fixturePrisma.feeCategory.findMany({
      where: { schoolId: ctx.school.id },
    });

    if (firstSchoolCategories.length > 0) {
      await request(app)
        .put(`/fees/categories/${firstSchoolCategories[0].id}`)
        .set("Authorization", authHeader(otherSchoolAccountantToken))
        .send({ name: "Hacked Category" })
        .expect(404); // findFirstOrThrow with wrong schoolId → 404
    }
  });

  it("should not be able to create payments for other school's student", async () => {
    const otherCat = await fixturePrisma.feeCategory.findFirst({
      where: { schoolId: ctx.school.id },
    });

    // Other school accountant tries to pay for first school's student
    await request(app)
      .post("/fees/payments/bulk")
      .set("Authorization", authHeader(otherSchoolAccountantToken))
      .send({
        studentId: ctx.student.id,
        academicYearId: ctx.year.id,
        paymentDate: "2081/01/15",
        items: [{ feeCategoryId: otherCat?.id, amount: 100 }],
      })
      .expect(404); // verifyStudent fails for wrong school
  });
});

// ─── ROLE AUTHORIZATION ─────────────────────────────────────────────────────────

describe("Fee role authorization", () => {
  let teacherToken: string;
  let accountantToken: string;

  beforeAll(async () => {
    await createTestUser(ctx.school.id, "TEACHER", {
      email: "teacher@feetest.com",
      password: "Test@123",
    });
    await createTestUser(ctx.school.id, "ACCOUNTANT", {
      email: "accountant@feetest.com",
      password: "Test@123",
    });
    teacherToken = (await loginAs("teacher@feetest.com")).token;
    accountantToken = (await loginAs("accountant@feetest.com")).token;
  });

  it("should allow ACCOUNTANT to view fee categories", async () => {
    await request(app)
      .get("/fees/categories")
      .set("Authorization", authHeader(accountantToken))
      .expect(200);
  });

  it("allows School Admin to review fees and blocks all fee writes", async () => {
    const admin = authHeader(adminToken);
    await request(app).get("/fees/categories").set("Authorization", admin).expect(200);
    await request(app).get(`/fees/student-ledger/${ctx.student.id}`).set("Authorization", admin)
      .query({ academicYearId: ctx.year.id }).expect(200);
    await request(app).get("/accountant-reports/defaulters").set("Authorization", admin)
      .query({ academicYearId: ctx.year.id }).expect(200);
    const writes = [
      ["post", "/fees/categories"], ["put", "/fees/categories/example"], ["delete", "/fees/categories/example"],
      ["post", "/fees/structure"], ["post", "/fees/structure/bulk"], ["delete", "/fees/structure/example"],
      ["post", "/fees/assignments"], ["delete", "/fees/assignments/example"],
      ["post", "/fees/overrides"], ["delete", "/fees/overrides/example"],
      ["post", "/fees/notices"], ["post", "/fees/payments/bulk"], ["delete", "/fees/payments/example"],
    ] as const;
    for (const [method, url] of writes) {
      await request(app)[method](url).set("Authorization", admin).expect(403);
    }
  });

  it("should allow ACCOUNTANT to create payments", async () => {
    const cat = await createTestFeeCategory(ctx.school.id, { name: "Acct Payment Test" });
    await fixturePrisma.feeStructure.create({
      data: { academicYearId: ctx.year.id, gradeId: ctx.grade.id, feeCategoryId: cat.id, amount: 1000, frequency: "MONTHLY" },
    });

    const res = await request(app)
      .post("/fees/payments/bulk")
      .set("Authorization", authHeader(accountantToken))
      .send({
        studentId: ctx.student.id,
        academicYearId: ctx.year.id,
        paymentDate: "2081/06/15",
        items: [{ feeCategoryId: cat.id, amount: 1000, paidMonth: "Kartik" }],
      })
      .expect(201);

    expect(res.body.data.receiptNumber).toBeDefined();
  });

  it("should deny TEACHER from accessing fee endpoints", async () => {
    await request(app)
      .get("/fees/categories")
      .set("Authorization", authHeader(teacherToken))
      .expect(403);
  });
});

// ─── NEPALI MONTHS ──────────────────────────────────────────────────────────────

describe("GET /fees/months", () => {
  it("should return list of Nepali months", async () => {
    const res = await request(app)
      .get("/fees/months")
      .set("Authorization", authHeader(financeToken))
      .expect(200);

    expect(Array.isArray(res.body.data)).toBe(true);
    expect(res.body.data).toContain("Baisakh");
    expect(res.body.data).toContain("Chaitra");
    expect(res.body.data.length).toBe(12);
  });
});

describe("Accountant fee audit regressions", () => {
  let audit: Awaited<ReturnType<typeof seedSchoolContext>>;
  let auth: string;
  let tuition: string;
  let individual: string;

  beforeAll(async () => {
    audit = await seedSchoolContext({ schoolCode: "FRA", adminEmail: "admin@fee-audit.test" });
    await createTestUser(audit.school.id, "ACCOUNTANT", { email: "accountant@fee-audit.test" });
    auth = authHeader((await loginAs("accountant@fee-audit.test")).token);
    tuition = (await createTestFeeCategory(audit.school.id, { name: "Audit Tuition" })).id;
    individual = (await createTestFeeCategory(audit.school.id, { name: "Audit Individual Fee" })).id;
  });

  it("creates and updates a monthly structure without an exam, then clears the grade", async () => {
    const scope = { academicYearId: audit.year.id, gradeId: audit.grade.id, effectiveMonth: "Baisakh" };
    const entry = { feeCategoryId: tuition, amount: 900, frequency: "MONTHLY" };
    const created = await request(app).post("/fees/structure").set("Authorization", auth)
      .send({ ...scope, ...entry }).expect(201);
    const updated = await request(app).post("/fees/structure").set("Authorization", auth)
      .send({ ...scope, ...entry, amount: 1000 }).expect(201);
    expect(updated.body.data).toMatchObject({ id: created.body.data.id, amount: 1000, examTypeId: null });

    const listed = await request(app).get("/fees/structure").set("Authorization", auth).query(scope).expect(200);
    expect(listed.body.data).toHaveLength(1);
    await request(app).post("/fees/structure/bulk").set("Authorization", auth)
      .send({ ...scope, entries: [] }).expect(201);
    const cleared = await request(app).get("/fees/structure").set("Authorization", auth).query(scope).expect(200);
    expect(cleared.body.data).toEqual([]);
  });

  it("counts individual fees in monthly targets and keeps early unpaid months outstanding", async () => {
    const academicYearId = audit.year.id;
    const studentId = audit.student.id;
    await request(app).post("/fees/structure/bulk").set("Authorization", auth).send({
      academicYearId, effectiveMonth: "Baisakh", gradeId: audit.grade.id,
      entries: [{ feeCategoryId: tuition, amount: 1000, frequency: "MONTHLY" }],
    }).expect(201);
    await request(app).post("/fees/assignments").set("Authorization", auth).send({
      studentId, academicYearId, effectiveMonth: "Baisakh", feeCategoryId: individual, amount: 50, frequency: "MONTHLY",
    }).expect(201);
    await request(app).post("/fees/overrides").set("Authorization", auth).send({
      studentId, academicYearId, effectiveMonth: "Baisakh", feeCategoryId: tuition, discountType: "PERCENTAGE", discountPercent: 20,
    }).expect(200);
    await request(app).post("/fees/payments/bulk").set("Authorization", auth).send({
      studentId, academicYearId, paymentDate: "2081/01/12", paymentMethod: "CASH",
      items: [
        { feeCategoryId: tuition, amount: 800, paidMonth: "Magh" },
        { feeCategoryId: individual, amount: 50, paidMonth: "Magh" },
      ],
    }).expect(201);

    const monthly = await request(app).get("/accountant-reports/monthly-summary").set("Authorization", auth)
      .query({ academicYearId, month: "Magh" }).expect(200);
    expect(monthly.body.data.months.find(({ month }: { month: string }) => month === "Magh"))
      .toMatchObject({ expected: 850, collected: 850, receiptCount: 1 });

    const overdue = await request(app).get("/accountant-reports/defaulters").set("Authorization", auth)
      .query({ academicYearId, currentMonth: "Baisakh" }).expect(200);
    expect(overdue.body.data.summary).toMatchObject({ totalDue: 850, totalDefaulters: 1 });
    expect(overdue.body.data.defaulters[0]).toMatchObject({ expectedUpTo: 850, totalPaid: 0, balance: 850, monthsPending: 1 });

    const overview = await request(app).get("/fees/section-overview").set("Authorization", auth)
      .query({ academicYearId, sectionId: audit.section.id, currentMonth: "Baisakh" }).expect(200);
    expect(overview.body.data.students[0]).toMatchObject({ balance: 850, totalPaid: 850, paidAgainstDue: 0, paidUpTo: "—" });
  });
});

it("applies individual scholarships and credits each exam in its scheduled month", async () => {
  const school = await seedSchoolContext({ schoolCode: "FEX", adminEmail: "admin@fee-exam.test" });
  await createTestUser(school.school.id, "ACCOUNTANT", { email: "accountant@fee-exam.test" });
  const auth = authHeader((await loginAs("accountant@fee-exam.test")).token);
  const academicYearId = school.year.id;
  const studentId = school.student.id;
  const gradeId = school.grade.id;
  const [tuition, transport, food, examFee] = await Promise.all(
    ["Tuition", "Transportation", "Food", "Exam"].map(name => createTestFeeCategory(school.school.id, { name })),
  );
  const subject = await fixturePrisma.subject.create({ data: { gradeId, name: "Math", fullTheoryMarks: 100 } });
  const first = await fixturePrisma.examType.create({ data: { academicYearId, name: "First" } });
  const second = await fixturePrisma.examType.create({ data: { academicYearId, name: "Second" } });
  await fixturePrisma.examRoutine.createMany({ data: [
    { gradeId, subjectId: subject.id, examTypeId: first.id, examDate: "2081/02/12" },
    { gradeId, subjectId: subject.id, examTypeId: second.id, examDate: "2081/03/12" },
  ] });
  await request(app).post("/fees/structure/bulk").set("Authorization", auth).send({
    academicYearId, gradeId, effectiveMonth: "Baisakh",
    entries: [
      { feeCategoryId: tuition.id, amount: 1000, frequency: "MONTHLY" },
      { feeCategoryId: examFee.id, amount: 300, frequency: "PER_EXAM", examTypeId: first.id },
      { feeCategoryId: examFee.id, amount: 400, frequency: "PER_EXAM", examTypeId: second.id },
    ],
  }).expect(201);
  for (const [feeCategoryId, amount] of [[transport.id, 200], [food.id, 150]] as const) {
    await request(app).post("/fees/assignments").set("Authorization", auth)
      .send({ academicYearId, studentId, feeCategoryId, effectiveMonth: "Baisakh", amount, frequency: "MONTHLY" }).expect(201);
  }
  await request(app).post("/fees/overrides").set("Authorization", auth).send({
    academicYearId, studentId, effectiveMonth: "Baisakh", feeCategoryId: tuition.id, discountType: "PERCENTAGE", discountPercent: 20,
  }).expect(200);
  await request(app).post("/fees/overrides").set("Authorization", auth).send({
    academicYearId, studentId, effectiveMonth: "Baisakh", feeCategoryId: food.id, discountType: "FLAT", overrideAmount: 120,
  }).expect(200);

  const unused = await createTestFeeCategory(school.school.id, { name: "Scholarship" });
  await request(app).post("/fees/overrides").set("Authorization", auth).send({
    academicYearId, studentId, effectiveMonth: "Baisakh", feeCategoryId: unused.id, discountType: "FLAT", overrideAmount: 1000,
  }).expect(400);
  // Older versions could save this record even though the student was never billed under this category.
  await fixturePrisma.studentFeeOverride.create({
    data: { academicYearId, studentId, feeCategoryId: unused.id, discountType: "FLAT", overrideAmount: 1000 },
  });
  const ledger = await request(app).get(`/fees/student-ledger/${studentId}`).set("Authorization", auth)
    .query({ academicYearId }).expect(200);
  const jestha = ledger.body.data.monthGrid[1];
  expect(ledger.body.data.scholarshipCategories.map(({ name }: { name: string }) => name))
    .toEqual(["Exam", "Food", "Transportation", "Tuition"]);
  expect(ledger.body.data.unappliedScholarships).toEqual([{ id: unused.id, name: "Scholarship" }]);
  expect(jestha.totalDue).toBe(1420);
  expect(jestha.categories).toEqual(expect.arrayContaining([
    expect.objectContaining({ categoryId: food.id, originalAmount: 150, amount: 120 }),
    expect.objectContaining({ categoryId: transport.id, amount: 200 }),
  ]));

  const receipt = await request(app).post("/fees/payments/bulk").set("Authorization", auth).send({
    academicYearId, studentId, paymentDate: "2081/02/10", paymentMethod: "CASH",
    items: jestha.categories.map(({ categoryId, amount }: { categoryId: string; amount: number }) => ({
      feeCategoryId: categoryId, amount, paidMonth: "Jestha",
    })),
  }).expect(201);
  const printed = await request(app).get(`/fees/receipt/${receipt.body.data.receiptNumber}`)
    .set("Authorization", auth).expect(200);
  expect(printed.body.data.totalAmount).toBe(1420);
  expect(printed.body.data.items).toContainEqual({ category: "Food", amount: 120, paidMonth: "Jestha" });

  const invoice = await request(app).get(`/fees/invoice/${studentId}`).set("Authorization", auth)
    .query({ academicYearId, month: "Ashadh" }).expect(200);
  expect(invoice.body.data.otherItems).toEqual([
    { feeCategoryId: examFee.id, category: "Exam (Second)", amount: 400, paidMonth: "Ashadh" },
  ]);
  const summary = await request(app).get("/accountant-reports/monthly-summary").set("Authorization", auth)
    .query({ academicYearId, month: "Jestha" }).expect(200);
  expect(summary.body.data.months[1]).toMatchObject({ expected: 1420, collected: 1420, receiptCount: 1 });
});


it("identifies unpaid fixed charges carried from Baisakh without counting them as new Jestha charges", async () => {
  const { school, admin, student, grade, year } = await seedSchoolContext({ schoolCode: "FIXQA" });
  const auth = authHeader((await loginAs(admin.email)).token);
  const annual = await createTestFeeCategory(school.id, { name: "Facilities" });
  const admission = await createTestFeeCategory(school.id, { name: "Admission" });
  const tuition = await createTestFeeCategory(school.id, { name: "Tuition" });
  await fixturePrisma.feeStructure.createMany({ data: [
    { gradeId: grade.id, academicYearId: year.id, feeCategoryId: annual.id, amount: 600, frequency: "ANNUAL" },
    { gradeId: grade.id, academicYearId: year.id, feeCategoryId: admission.id, amount: 400, frequency: "ONE_TIME" },
    { gradeId: grade.id, academicYearId: year.id, feeCategoryId: tuition.id, amount: 2000, frequency: "MONTHLY" },
  ] });
  const invoice = async (month: string) => (await request(app).get(`/fees/invoice/${student.id}`)
    .set("Authorization", auth).query({ academicYearId: year.id, month }).expect(200)).body.data;
  const baisakh = await invoice("Baisakh");
  expect(baisakh.otherItems.every((item: { carriedFromMonth?: string }) => !item.carriedFromMonth)).toBe(true);
  const jestha = await invoice("Jestha");
  expect(jestha).toMatchObject({ totalArrears: 2000, totalCurrent: 2000, totalOther: 1000, grandTotal: 5000 });
  expect(jestha.otherItems).toEqual(expect.arrayContaining([
    { feeCategoryId: annual.id, category: "Facilities", amount: 600, carriedFromMonth: "Baisakh" },
    { feeCategoryId: admission.id, category: "Admission", amount: 400, carriedFromMonth: "Baisakh" },
  ]));
});

it("preserves an issued receipt and historical Cash Book after a category rename and later correction", async () => {
  const category = await createTestFeeCategory(ctx.school.id, { name: "Original Annual Fee" });
  await fixturePrisma.feeStructure.create({ data: {
    academicYearId: ctx.year.id, gradeId: ctx.grade.id, feeCategoryId: category.id, amount: 275, frequency: "ANNUAL",
  } });
  const auth = authHeader(financeToken);
  const today = todayInNepalBS();
  const yesterday = addDaysBS(today, -1);
  const posted = await request(app).post("/fees/payments/bulk").set("Authorization", auth).send({
    studentId: ctx.student.id, academicYearId: ctx.year.id, paymentDate: yesterday,
    items: [{ feeCategoryId: category.id, amount: 275 }],
  }).expect(201);
  const { receiptNumber } = posted.body.data;

  const monthly = await request(app).get("/accountant-reports/monthly-summary").set("Authorization", auth)
    .query({ academicYearId: ctx.year.id }).expect(200);
  expect(monthly.body.data.fixedFees).toMatchObject({ expected: 275, collected: 275, receiptCount: 1 });
  expect(monthly.body.data.totalExpected).toBe(
    monthly.body.data.months.reduce((sum, month) => sum + month.expected, 0) + 275,
  );

  await request(app).put(`/fees/categories/${category.id}`).set("Authorization", auth)
    .send({ name: "New Annual Fee Name" }).expect(200);
  const payment = await fixturePrisma.feePayment.findFirstOrThrow({ where: { receiptNumber, academicYearId: ctx.year.id } });
  await request(app).delete(`/fees/payments/${payment.id}`).set("Authorization", auth).send({ reason: "Synthetic correction test" }).expect(200);

  const [reprint, thenBook, nowBook] = await Promise.all([
    request(app).get(`/fees/receipt/${receiptNumber}`).set("Authorization", auth).expect(200),
    request(app).get("/accountant-reports/daily-cashbook").query({ date: yesterday, academicYearId: ctx.year.id }).set("Authorization", auth).expect(200),
    request(app).get("/accountant-reports/daily-cashbook").query({ date: today, academicYearId: ctx.year.id }).set("Authorization", auth).expect(200),
  ]);
  const original = { category: "Original Annual Fee", amount: 275, paidMonth: null };
  expect(reprint.body.data).toMatchObject({ totalAmount: 275, items: [original], corrections: [{ ...original, date: today }] });
  expect(thenBook.body.data.receipts).toContainEqual(expect.objectContaining({ receiptNumber, total: 275 }));
  expect(nowBook.body.data.corrections).toContainEqual(expect.objectContaining({ receiptNumber, ...original }));
  const { grandTotal, grossTotal, correctionTotal } = nowBook.body.data;
  expect(grandTotal).toBe((Math.round(grossTotal * 100) - Math.round(correctionTotal * 100)) / 100);
});

it("preserves fee filter errors and checks the academic year before the effective month", async () => {
  const auth = authHeader(financeToken);
  const structure = () => request(app).get("/fees/structure").set("Authorization", auth);
  await structure().query({ academicYearId: "unknown-year", effectiveMonth: "invalid" })
    .expect(404, { error: "Academic year not found or access denied" });
  await structure().query({ academicYearId: ctx.year.id, effectiveMonth: "invalid" }).expect(400, {
    error: "Validation Error",
    details: [{ field: "", message: "Choose a valid effective month." }],
  });
  await request(app).get("/fees/assignments").set("Authorization", auth)
    .expect(400, { error: "studentId and academicYearId required" });
});

it("preserves financial report query errors and the school-wide dashboard options", async () => {
  const report = (path: string) => request(app).get(`/accountant-reports/${path}`)
    .set("Authorization", authHeader(financeToken));

  await report("daily-cashbook").query({ date: todayInNepalBS() })
    .expect(400, { error: "date and academicYearId are required" });
  await report("daily-cashbook").query({ date: todayInNepalBS(), allYears: "true" }).expect(200);
  await report("payment-history").expect(400, { error: "academicYearId is required" });
  const history = await report("payment-history").query({ dashboard: "true", page: "-2", limit: "150" }).expect(200);
  expect(history.body.data).toMatchObject({ page: 1, hasMore: expect.any(Boolean) });

  for (const path of ["defaulters", "discounts", "monthly-summary", "student-count"]) {
    await report(path).expect(400, { error: "academicYearId is required" });
  }
});

describe("Fee precision and overlapping assignments", () => {
  it("bills the grade rate once when a grade adopts an existing individual fee", async () => {
    const school = await seedSchoolContext({ schoolCode: "FOV", adminEmail: "admin@fee-overlap.test" });
    await createTestUser(school.school.id, "ACCOUNTANT", { email: "accountant@fee-overlap.test" });
    const auth = authHeader((await loginAs("accountant@fee-overlap.test")).token);
    const academicYearId = school.year.id;
    const studentId = school.student.id;
    const food = await createTestFeeCategory(school.school.id, { name: "Food" });
    const transport = await createTestFeeCategory(school.school.id, { name: "Transport" });

    for (const [feeCategoryId, amount] of [[food.id, 80.25], [transport.id, 100.49]] as const) {
      await request(app).post("/fees/assignments").set("Authorization", auth).send({
        academicYearId, studentId, feeCategoryId, effectiveMonth: "Baisakh", amount, frequency: "MONTHLY",
      }).expect(201);
    }
    await request(app).post("/fees/structure").set("Authorization", auth).send({
      academicYearId, effectiveMonth: "Baisakh", gradeId: school.grade.id, feeCategoryId: food.id, amount: 100.50, frequency: "MONTHLY",
    }).expect(201);

    const [invoice, ledger, monthly, defaulters, dashboardDefaulters] = await Promise.all([
      request(app).get(`/fees/invoice/${studentId}`).query({ academicYearId, month: "Baisakh" }).set("Authorization", auth).expect(200),
      request(app).get(`/fees/student-ledger/${studentId}`).query({ academicYearId }).set("Authorization", auth).expect(200),
      request(app).get("/accountant-reports/monthly-summary").query({ academicYearId }).set("Authorization", auth).expect(200),
      request(app).get("/accountant-reports/defaulters").query({ academicYearId, currentMonth: "Baisakh" }).set("Authorization", auth).expect(200),
      request(app).get("/accountant-reports/defaulters").query({ academicYearId, currentMonth: "Baisakh", summaryOnly: "true" })
        .set("Authorization", auth).expect(200),
    ]);
    expect(invoice.body.data.currentItems).toMatchObject([{ category: "Food", amount: 100.5 }, { category: "Transport", amount: 100.49 }]);
    expect(invoice.body.data.totalCurrent).toBe(200.99);
    expect(ledger.body.data.monthGrid[0]).toMatchObject({ totalDue: 200.99 });
    expect(monthly.body.data.months[0]).toMatchObject({ expected: 200.99 });
    expect(defaulters.body.data.summary.totalDue).toBe(200.99);
    expect(dashboardDefaulters.body.data).toEqual({ currentMonth: "Baisakh", summary: defaulters.body.data.summary });
    const pay = (amount: number) => request(app).post("/fees/payments/bulk").set("Authorization", auth).send({
      studentId, academicYearId, paymentDate: todayInNepalBS(),
      items: [{ feeCategoryId: food.id, amount, paidMonth: "Baisakh" }],
    });
    await pay(100.51).expect(409);
    await pay(100.50).expect(201);
    await pay(0.01).expect(409);
  });

  it("keeps scholarship and payment values to the paisa across the ledger and reports", async () => {
    const school = await seedSchoolContext({ schoolCode: "FPR", adminEmail: "admin@fee-precision.test" });
    await createTestUser(school.school.id, "ACCOUNTANT", { email: "accountant@fee-precision.test" });
    const auth = authHeader((await loginAs("accountant@fee-precision.test")).token);
    const { id: academicYearId } = school.year;
    const { id: studentId } = school.student;
    const tuition = await createTestFeeCategory(school.school.id, { name: "Tuition" });
    const annual = await createTestFeeCategory(school.school.id, { name: "Annual fee" });
    const structure = (feeCategoryId: string, amount: number, frequency: string) =>
      request(app).post("/fees/structure").set("Authorization", auth).send({
        academicYearId, effectiveMonth: "Baisakh", gradeId: school.grade.id, feeCategoryId, amount, frequency,
      });
    await structure(tuition.id, 999.001, "MONTHLY").expect(400);
    await structure(tuition.id, 999, "MONTHLY").expect(201);
    await structure(annual.id, 90, "ANNUAL").expect(201);
    const scholarship = (feeCategoryId: string, details: object) =>
      request(app).post("/fees/overrides").set("Authorization", auth).send({ academicYearId, studentId, feeCategoryId, effectiveMonth: "Baisakh", ...details });
    await scholarship(tuition.id, { discountType: "PERCENTAGE", discountPercent: 12.5 }).expect(200);
    await scholarship(annual.id, { discountType: "FLAT", overrideAmount: 50.25 }).expect(200);

    const date = todayInNepalBS();
    const posted = await request(app).post("/fees/payments/bulk").set("Authorization", auth).send({
      studentId, academicYearId, paymentDate: date,
      items: [0.10, 0.20].map(amount => ({ feeCategoryId: tuition.id, amount, paidMonth: "Baisakh" })),
    }).expect(201);
    const { receiptNumber } = posted.body.data;
    const get = (url: string, query: object = {}) =>
      request(app).get(url).query(query).set("Authorization", auth).expect(200);
    const [receipt, cashBook, dashboard, monthly, section, ledger, invoice] = await Promise.all([
      get(`/fees/receipt/${receiptNumber}`),
      get("/accountant-reports/daily-cashbook", { academicYearId, date }),
      get("/accountant-reports/dashboard-collections"),
      get("/accountant-reports/monthly-summary", { academicYearId }),
      get("/fees/section-overview", { academicYearId, sectionId: school.section.id, currentMonth: "Baisakh" }),
      get(`/fees/student-ledger/${studentId}`, { academicYearId }),
      get(`/fees/invoice/${studentId}`, { academicYearId, month: "Baisakh" }),
    ]);
    expect(receipt.body.data.totalAmount).toBe(0.30);
    expect(cashBook.body.data).toMatchObject({ grandTotal: 0.30, totalReceipts: 1, receipts: [{ receiptNumber, total: 0.30 }] });
    expect(dashboard.body.data.current).toEqual({ amount: 0.30, receipts: 1 });
    expect(monthly.body.data).toMatchObject({ totalCollected: 0.30, fixedFees: { expected: 50.25 } });
    expect(monthly.body.data.months[0]).toMatchObject({ expected: 874.13, collected: 0.30 });
    expect(section.body.data.students[0]).toMatchObject({ totalPaid: 0.30, paidAgainstDue: 0.30, balance: 924.08 });
    expect(ledger.body.data.monthGrid[0]).toMatchObject({ totalDue: 874.13, totalPaid: 0.30 });
    expect(invoice.body.data).toMatchObject({ totalCurrent: 873.83, totalOther: 50.25, grandTotal: 924.08 });
  });
});

it("preserves paid and unpaid past months when rates, scholarships and individual fees change", async () => {
  const demo = await seedSchoolContext({ schoolCode: "FMT", adminEmail: "admin@fee-months.test", yearBS: "2083" });
  await createTestUser(demo.school.id, "ACCOUNTANT", { email: "accountant@fee-months.test" });
  const auth = authHeader((await loginAs("accountant@fee-months.test")).token);
  const academicYearId = demo.year.id;
  const studentId = demo.student.id;
  const gradeId = demo.grade.id;
  const [tuition, food, transport, annual] = await Promise.all(
    ["Tuition", "Food", "Transport", "Annual Fee"].map(name => createTestFeeCategory(demo.school.id, { name })),
  );

  // Existing schools enter the migration with unversioned rates.
  await fixturePrisma.feeStructure.createMany({ data: [
    { academicYearId, gradeId, feeCategoryId: tuition.id, amount: 2000, frequency: "MONTHLY" },
    { academicYearId, gradeId, feeCategoryId: annual.id, amount: 500, frequency: "ANNUAL" },
  ] });
  const assignment = await fixturePrisma.studentFeeAssignment.create({
    data: { academicYearId, studentId, feeCategoryId: food.id, amount: 300, frequency: "MONTHLY" },
  });
  const scholarship = await fixturePrisma.studentFeeOverride.create({
    data: { academicYearId, studentId, feeCategoryId: tuition.id, discountType: "PERCENTAGE", discountPercent: 25, overrideAmount: 0 },
  });

  const post = (path: string, data: object) => request(app).post(path).set("Authorization", auth).send(data);
  const get = async (path: string, query: object = {}) => {
    const response = await request(app).get(path).set("Authorization", auth).query(query).expect(200);
    return response.body.data;
  };
  const date = "2083/06/21";
  const receipt = await post("/fees/payments/bulk", {
    academicYearId, studentId, paymentDate: date, paymentMethod: "CASH",
    items: [
      { feeCategoryId: tuition.id, amount: 1500, paidMonth: "Ashwin" },
      { feeCategoryId: food.id, amount: 300, paidMonth: "Ashwin" },
      { feeCategoryId: annual.id, amount: 500 },
    ],
  }).expect(201);
  const receiptPath = `/fees/receipt/${receipt.body.data.receiptNumber}`;
  const ledgerPath = `/fees/student-ledger/${studentId}`;
  const cashBookPath = "/accountant-reports/daily-cashbook";
  const defaultersPath = "/accountant-reports/defaulters";
  const reportsPath = "/accountant-reports/monthly-summary";
  const [before, originalReceipt, originalCashBook, originalDefaulters, originalSummary] = await Promise.all([
    get(ledgerPath, { academicYearId }),
    get(receiptPath),
    get(cashBookPath, { academicYearId, date }),
    get(defaultersPath, { academicYearId, currentMonth: "Kartik" }),
    get(reportsPath, { academicYearId }),
  ]);
  expect(before.monthGrid[5]).toMatchObject({ month: "Ashwin", totalDue: 1800, totalPaid: 1800, status: "PAID" });
  expect(before.monthGrid[6]).toMatchObject({ month: "Kartik", totalDue: 1800, totalPaid: 0, status: "UNPAID" });

  await post("/fees/structure", {
    academicYearId, gradeId, effectiveMonth: "Magh", feeCategoryId: tuition.id, amount: 2600, frequency: "MONTHLY",
  }).expect(201);
  await post("/fees/structure/bulk", {
    academicYearId, gradeId, effectiveMonth: "Mangsir", entries: [
      { feeCategoryId: tuition.id, amount: 2400, frequency: "MONTHLY" },
      { feeCategoryId: annual.id, amount: 700, frequency: "ANNUAL" },
    ],
  }).expect(201);
  await post("/fees/overrides", {
    academicYearId, studentId, effectiveMonth: "Mangsir", feeCategoryId: tuition.id, discountType: "PERCENTAGE", discountPercent: 50,
  }).expect(200);
  for (const [feeCategoryId, amount] of [[food.id, 450], [transport.id, 100.25]] as const) {
    await post("/fees/assignments", {
      academicYearId, studentId, effectiveMonth: "Mangsir", feeCategoryId, amount, frequency: "MONTHLY",
    }).expect(201);
  }
  const [after, reprint, cashBook, defaulters, summary, invoice] = await Promise.all([
    get(ledgerPath, { academicYearId }),
    get(receiptPath),
    get(cashBookPath, { academicYearId, date }),
    get(defaultersPath, { academicYearId, currentMonth: "Kartik" }),
    get(reportsPath, { academicYearId }),
    get(`/fees/invoice/${studentId}`, { academicYearId, month: "Mangsir" }),
  ]);
  expect(after.monthGrid.slice(0, 7)).toEqual(before.monthGrid.slice(0, 7));
  expect(after.fixedFees).toEqual(before.fixedFees);
  expect(after.monthGrid[7]).toMatchObject({ month: "Mangsir", totalDue: 1750.25, totalPaid: 0 });
  expect(after.monthGrid[9]).toMatchObject({ month: "Magh", totalDue: 1850.25 });
  expect(invoice.totalCurrent).toBe(1750.25);
  expect(invoice.arrearItems.filter(item => item.paidMonth === "Kartik").map(item => item.amount).sort((a, b) => a - b))
    .toEqual([300, 1500]);
  expect(defaulters).toEqual(originalDefaulters);
  expect(summary.months.slice(0, 7)).toEqual(originalSummary.months.slice(0, 7));
  expect(summary.months[7].expected).toBe(1750.25);
  expect(reprint).toEqual(originalReceipt);
  expect(cashBook).toEqual(originalCashBook);
  expect(cashBook).toMatchObject({ grandTotal: 2300, totalReceipts: 1 });

  for (const path of [`/fees/overrides/${scholarship.id}`, `/fees/assignments/${assignment.id}`]) {
    await request(app).delete(path).set("Authorization", auth).send({ effectiveMonth: "Poush" }).expect(200);
  }
  const afterRemoval = await get(ledgerPath, { academicYearId });
  expect(afterRemoval.monthGrid.slice(0, 8)).toEqual(after.monthGrid.slice(0, 8));
  expect(afterRemoval.monthGrid[8]).toMatchObject({ month: "Poush", totalDue: 2500.25 });
  expect(afterRemoval.recentPayments).toEqual(before.recentPayments);

  await post("/fees/payments/bulk", {
    academicYearId, studentId, paymentDate: "2083/08/01", paymentMethod: "CASH",
    items: [{ feeCategoryId: tuition.id, amount: 0.01, paidMonth: "Ashwin" }],
  }).expect(409);
  const arrearsReceipt = await post("/fees/payments/bulk", {
    academicYearId, studentId, paymentDate: "2083/08/01", paymentMethod: "CASH",
    items: [
      { feeCategoryId: tuition.id, amount: 1500, paidMonth: "Kartik" },
      { feeCategoryId: food.id, amount: 300, paidMonth: "Kartik" },
    ],
  }).expect(201);
  expect(await get(`/fees/receipt/${arrearsReceipt.body.data.receiptNumber}`)).toMatchObject({ totalAmount: 1800 });
  const settled = await get(ledgerPath, { academicYearId });
  expect(settled.monthGrid[6]).toMatchObject({ month: "Kartik", totalDue: 1800, totalPaid: 1800, status: "PAID" });
});

it("filters notices, records revisions, rejects stale edits and keeps cancelled history without changing payments", async () => {
  const credentials = authHeader(financeToken);
  const before = await fixturePrisma.feePayment.count();
  const period = { academicYearId: ctx.year.id, month: "Falgun" };
  const issue = () => request(app).post("/fees/notices").set("Authorization", credentials)
    .send({ ...period, studentId: ctx.student.id, dueDate: "2081/11/10" });
  const original = (await issue().expect(200)).body.data;
  const list = () => request(app).get("/fees/notices").set("Authorization", credentials)
    .query({ ...period, register: "1", gradeId: ctx.grade.id, sectionId: ctx.section.id, reference: original.reference }).expect(200);
  const [row] = (await list()).body.data.rows;
  expect(row.dueDate).toBe("2081/11/10");
  const change = (version: number, action: string) => request(app).post("/fees/notices/" + row.id + "/change")
    .set("Authorization", credentials).send({ version, action, reason: "Test correction", dueDate: "2081/11/15" });
  await change(1, "REVISE").expect(200);
  expect((await issue()).body.data).toMatchObject({ reference: original.reference, dueDate: "2081/11/15", version: 2 });
  await change(1, "CANCEL").expect(409);
  await change(2, "CANCEL").expect(200);
  await issue().expect(409);
  expect((await list()).body.data.rows[0].status).toBe("Cancelled");
  const history = await request(app).get("/fees/notices/" + row.id + "/history").set("Authorization", credentials).expect(200);
  expect(history.body.data.history[1].snapshot).toEqual(original);
  expect(await fixturePrisma.feePayment.count()).toBe(before);
});

it("starts fees at enrollment, preserves existing students and protects payments during corrections", async () => {
  const school = await seedSchoolContext({ schoolCode: "MID", gradeName: "Grade 5", adminEmail: "admin@mid.test" });
  const accountant = await createTestUser(school.school.id, "ACCOUNTANT", { email: "accountant@mid.test" });
  const auth = authHeader((await loginAs(accountant.email)).token);
  const academicYearId = school.year.id;
  const gradeId = school.grade.id;
  const sectionId = school.section.id;
  const post = (path: string) => request(app).post(path).set("Authorization", auth);
  const get = (path: string, params = {}) => request(app).get(path).set("Authorization", auth).query({ academicYearId, ...params }).expect(200);
  const admission = await post("/admissions").send({
    studentName: "Aarav Sharma", appliedDate: "2081/03/05", academicYearId, applyingForGradeId: gradeId, guardianName: "Test Guardian",
  }).expect(201);
  const path = `/admissions/${admission.body.data.id}`;
  await post(path + "/approve").send({ reviewedDate: "2081/03/06" }).expect(200);
  await post(path + "/enroll").send({ sectionId, feeStartMonth: "invalid" }).expect(400);
  const { studentId } = (await post(path + "/enroll").send({ sectionId, feeStartMonth: "Ashadh" }).expect(200)).body.data;
  const [tuition, hostel, annual, exam] = await Promise.all(["Tuition", "Hostel", "Annual", "Exam"].map(name =>
    createTestFeeCategory(school.school.id, { name })));
  const subject = await fixturePrisma.subject.create({ data: { gradeId, name: "Math", fullTheoryMarks: 100 } });
  const term = await fixturePrisma.examType.create({ data: { academicYearId, name: "First" } });
  await fixturePrisma.examRoutine.create({ data: { gradeId, subjectId: subject.id, examTypeId: term.id, examDate: "2081/02/12" } });
  await post("/fees/structure/bulk").send({ academicYearId, gradeId, effectiveMonth: "Baisakh", entries: [
    { feeCategoryId: tuition.id, amount: 2500, frequency: "MONTHLY" },
    { feeCategoryId: annual.id, amount: 1000, frequency: "ANNUAL" },
    { feeCategoryId: exam.id, amount: 300, frequency: "PER_EXAM", examTypeId: term.id },
  ] }).expect(201);
  await post("/fees/assignments").send({ academicYearId, studentId, feeCategoryId: hostel.id, amount: 4000,
    frequency: "MONTHLY", effectiveMonth: "Shrawan" }).expect(201);
  const ledgerPath = "/fees/student-ledger/" + studentId;
  const ledger = (await get(ledgerPath)).body.data;
  expect(ledger.feeStartMonth).toBe("Ashadh");
  expect(ledger.monthGrid.slice(0, 2).map((m: { status: string }) => m.status)).toEqual(["NOT_APPLICABLE", "NOT_APPLICABLE"]);
  expect(ledger.monthGrid.slice(0, 4).map((m: { totalDue: number }) => m.totalDue)).toEqual([0, 0, 2500, 6500]);
  expect(ledger.fixedFees).toEqual([expect.objectContaining({ dueMonth: "Ashadh", amount: 1000 })]);
  expect((await get("/fees/student-ledger/" + school.student.id)).body.data.feeStartMonth).toBe("Baisakh");
  const earlier = { currentMonth: "Jestha" };
  const overview = await get("/fees/section-overview", { sectionId, ...earlier });
  expect(overview.body.data.students).toContainEqual(expect.objectContaining({ id: studentId, beforeFeeStart: true, balance: 0 }));
  expect((await get("/accountant-reports/defaulters", earlier)).body.data.defaulters).toHaveLength(1);
  expect((await get("/accountant-reports/monthly-summary", { month: "Jestha" })).body.data.months[1].expected).toBe(2800);
  expect((await get("/fees/invoice/" + studentId, { month: "Jestha" })).body.data.beforeFeeStart).toBe(true);
  await post("/fees/notices").send({ academicYearId, studentId, month: "Jestha" }).expect(409);
  const bulk = await post("/fees/notices").send({ academicYearId, sectionId, month: "Jestha" }).expect(200);
  expect(bulk.body.data).toHaveLength(1);
  const pay = (paidMonth: string) => post("/fees/payments/bulk").send({
    studentId, academicYearId, paymentDate: "2081/03/10", paymentMethod: "CASH",
    items: [{ feeCategoryId: tuition.id, paidMonth, amount: 2500 }],
  });
  await pay("Jestha").expect(409);
  expect(await fixturePrisma.feePayment.count({ where: { studentId } })).toBe(0);
  await pay("Ashadh").expect(201);
  const correct = (feeStartMonth: string) => request(app).put(ledgerPath + "/fee-start").set("Authorization", auth)
    .send({ academicYearId, previousMonth: "Ashadh", feeStartMonth, reason: "Verified admission date" });
  await correct("Shrawan").expect(409);
  await correct("Jestha").expect(200);
  await correct("Baisakh").expect(409);
  expect((await get(ledgerPath)).body.data.monthGrid[2].totalPaid).toBe(2500);
  expect(await fixturePrisma.auditLog.count({ where: { entityId: studentId, action: "FEE_START_CORRECTED" } })).toBe(1);
});

it("preserves fee receipt replay status, payment pagination, and private notice responses", async () => {
  const date = todayInNepalBS();
  const school = await seedSchoolContext({ schoolCode: "FAPI", yearBS: date.slice(0, 4) });
  const accountant = await createTestUser(school.school.id, "ACCOUNTANT");
  const authorization = authHeader((await loginAs(accountant.email)).token);
  const academicYearId = school.year.id;
  const studentId = school.student.id;
  const category = await createTestFeeCategory(school.school.id, { name: "Contract tuition" });
  await fixturePrisma.feeStructure.create({
    data: { academicYearId, gradeId: school.grade.id, feeCategoryId: category.id, amount: 125, frequency: "MONTHLY" },
  });
  const post = (path: string) => request(app).post(path).set("Authorization", authorization);
  const get = (path: string) => request(app).get(path).set("Authorization", authorization);

  const notice = (await post("/fees/notices").send({ academicYearId, studentId, month: "Baisakh" }).expect(200)).body.data;
  const register = await get("/fees/notices").query({ academicYearId, reference: notice.reference, register: "1" }).expect(200);
  expect(register.headers["cache-control"]).toBe("private, no-store");
  expect(register.body.data.rows).toHaveLength(1);
  expect(register.body.data.next).toBeNull();
  const history = await get("/fees/notices/" + register.body.data.rows[0].id + "/history").expect(200);
  expect(history.headers["cache-control"]).toBe("private, no-store");

  const requestKey = randomUUID();
  const payment = {
    studentId, academicYearId, paymentDate: date, requestKey, noticeReference: notice.reference,
    items: [{ feeCategoryId: category.id, amount: 125, paidMonth: "Baisakh" }],
  };
  const recorded = (await post("/fees/payments/bulk").send(payment).expect(201)).body.data;
  expect(recorded).toEqual({ message: "1 payments recorded", receiptNumber: expect.any(String), totalAmount: 125 });
  await post("/fees/payments/bulk").send(payment).expect(200, {
    data: { ...recorded, message: "Payment already recorded" },
  });
  await post("/fees/payments/bulk").send({ ...payment, remarks: "Different request" }).expect(409);

  const list = (await get("/fees/payments").query({ academicYearId, studentId, page: 1, limit: 1 }).expect(200)).body;
  expect(list).toEqual({
    data: [expect.objectContaining({ receiptNumber: recorded.receiptNumber, amount: 125 })],
    total: 1, page: 1, pages: 1,
  });
});

it("paginates complete receipts ten at a time without splitting lines", async () => {
  const school=await seedSchoolContext({schoolCode:"PAGE10",adminEmail:"admin@page10.test"});
  await createTestUser(school.school.id,"ACCOUNTANT",{email:"accountant@page10.test"});
  const auth=authHeader((await loginAs("accountant@page10.test")).token);
  const category=await createTestFeeCategory(school.school.id,{name:"Pagination tuition"});
  const extra=await createTestFeeCategory(school.school.id,{name:"Pagination food"});
  await fixturePrisma.feePayment.createMany({data:Array.from({length:12},(_,i)=>[category.id,extra.id].map(feeCategoryId=>({studentId:school.student.id,academicYearId:school.year.id,feeCategoryId,amount:10,paymentDate:"2081/01/05",receiptNumber:`RCP-PAGE10-${String(i+1).padStart(6,"0")}`,createdAt:new Date(2026,0,1,0,i)}))).flat()});
  const history=async(page:number)=>(await request(app).get("/accountant-reports/payment-history").query({dashboard:"true",page,limit:10}).set("Authorization",auth).expect(200)).body.data;
  const first=await history(1),second=await history(2);
  expect(first.hasMore).toBe(true);expect(second.hasMore).toBe(false);
  expect(first.payments).toHaveLength(20);expect(second.payments).toHaveLength(4);
  const a=new Set(first.payments.map((p:any)=>p.receiptNumber)),b=new Set(second.payments.map((p:any)=>p.receiptNumber));
  expect(a.size).toBe(10);expect(b.size).toBe(2);expect([...a].every(n=>!b.has(n))).toBe(true);
});
