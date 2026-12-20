import { randomUUID } from "node:crypto";
import request from "supertest";
import { addDaysBS } from "../../modules/calendar/bsRange.service";
import { todayInNepalBS } from "../../modules/fees/payments/feeReceiptDate.service";
import {
  app, fixturePrisma, authHeader, cleanDatabase, createTestFeeCategory, createTestUser,
  disconnectDatabase, loginAs, seedSchoolContext,
} from "../helpers";

const endpoint = "/accounting/financial-statements";
const to = todayInNepalBS();
const from = addDaysBS(to, -2);
const prior = addDaysBS(from, -1);
let accountant: string;
let admin: string;
let other: string;
let teacher: string;

beforeAll(async () => {
  await cleanDatabase();
  const school = await seedSchoolContext({ schoolCode: "FST", adminEmail: "admin@statements.test" });
  const foreign = await seedSchoolContext({ schoolCode: "FOR", adminEmail: "admin@other-statements.test" });
  await createTestUser(school.school.id, "ACCOUNTANT", { email: "accountant@statements.test" });
  await createTestUser(school.school.id, "TEACHER", { email: "teacher@statements.test" });
  accountant = authHeader((await loginAs("accountant@statements.test")).token);
  admin = authHeader((await loginAs(school.admin.email, school.adminPassword)).token);
  other = authHeader((await loginAs(foreign.admin.email, foreign.adminPassword)).token);
  teacher = authHeader((await loginAs("teacher@statements.test")).token);

  const post = async (url: string, data: object) =>
    (await request(app).post(url).set("Authorization", accountant).send(data).expect(201)).body.data;
  await post("/accounting/ledgers/starter", {});
  const chart = (await request(app).get("/accounting/ledgers").set("Authorization", accountant).expect(200)).body.data;
  const ledger = (name: string) => chart.find(entry => entry.name === name).id;
  const bank = ledger("Bank");
  const capital = ledger("Opening Balance Equity");
  const expense = ledger("Printing & Stationery");
  const petty = ledger("Petty Cash");
  const otherIncome = await post("/accounting/ledgers", { code: "4100", name: "Other income", group: "INDIRECT_INCOME" });
  const voucher = (postingDate: string, data: object) => post("/accounting/journals", {
    postingDate, narration: "Synthetic financial statements fixture", requestKey: randomUUID(), ...data,
  });
  await voucher(prior, { kind: "JOURNAL", lines: [
    { ledgerId: bank, debit: "5000", credit: "0" },
    { ledgerId: capital, debit: "0", credit: "5000" },
  ] });
  await voucher(prior, { kind: "RECEIPT", toLedgerId: bank, fromLedgerId: otherIncome.id, amount: "100" });
  await voucher(from, { kind: "PAYMENT", fromLedgerId: bank, toLedgerId: expense, amount: "120.25" });
  await voucher(to, { kind: "CONTRA", fromLedgerId: bank, toLedgerId: petty, amount: "300" });
  await voucher(addDaysBS(to, 1), { kind: "PAYMENT", fromLedgerId: bank, toLedgerId: expense, amount: "1" });

  const tuition = await createTestFeeCategory(school.school.id, { name: "Tuition" });
  await fixturePrisma.feeStructure.create({
    data: { gradeId: school.grade.id, academicYearId: school.year.id, feeCategoryId: tuition.id, amount: 1250.67 },
  });
  const receipt = await post("/fees/payments/bulk", {
    studentId: school.student.id, academicYearId: school.year.id, paymentDate: to, paymentMethod: "BANK",
    items: [{ feeCategoryId: tuition.id, amount: 1250.67, paidMonth: "Baisakh" }],
  });
  await post("/accounting/bank-reconciliation", {
    feeReceiptNumber: receipt.receiptNumber, statementDate: to, statementReference: "STATEMENTS-BANK", amount: "1250.67",
  });

  const group = await post("/inventory/groups", { name: "Shop" });
  const category = await post("/inventory/categories", { groupId: group.id, name: "Notebooks" });
  const item = await post("/inventory/items", { categoryId: category.id, code: "NOTE", name: "Notebook", unit: "piece" });
  const supplier = await post("/accounting/ledgers", { code: "2101", name: "Supplier", group: "CURRENT_LIABILITIES" });
  const customer = await post("/accounting/ledgers", { code: "1201", name: "Customer", group: "CURRENT_ASSETS" });
  const stock = (data: object) => post("/inventory/documents", {
    postingDate: to, narration: "Synthetic merchandise", requestKey: randomUUID(), ...data,
  });
  const purchase = await stock({
    kind: "PURCHASE", partyLedgerId: supplier.id, lines: [{ itemId: item.id, quantity: "10", unitPrice: "50" }],
  });
  const sale = await stock({
    kind: "SALE", partyLedgerId: customer.id, lines: [{ itemId: item.id, quantity: "4", unitPrice: "80" }],
  });
  await stock({ kind: "DEBIT_NOTE", originalId: purchase.id, lines: [{ originalLineId: purchase.lines[0].id, quantity: "2" }] });
  await stock({ kind: "CREDIT_NOTE", originalId: sale.id, lines: [{ originalLineId: sale.lines[0].id, quantity: "1" }] });
});

afterAll(async () => {
  await cleanDatabase();
  await disconnectDatabase();
});

it("reconciles the three reports against posted vouchers and inventory returns, to the paisa", async () => {
  const res = await request(app).get(endpoint).set("Authorization", accountant).query({ from, to }).expect(200);
  const { trialBalance, profitAndLoss, balanceSheet } = res.body.data;
  expect(trialBalance).toMatchObject({ totalDebit: "6990.67", totalCredit: "6990.67", difference: "0.00" });
  const chart = (await request(app).get("/accounting/ledgers").set("Authorization", accountant)
    .query({ asOf: to }).expect(200)).body.data;
  for (const row of trialBalance.rows) {
    const bookBalance = chart.find(ledger => ledger.id === row.id).balance;
    expect(row.debit === "0.00" && row.credit !== "0.00" ? `-${row.credit}` : row.debit).toBe(bookBalance);
  }

  expect(profitAndLoss).toMatchObject({ totalIncome: "240.00", totalExpenses: "270.25", netResult: "-30.25" });
  expect(profitAndLoss.income).toContainEqual(expect.objectContaining({ name: "Stock Sales", amount: "240.00" }));
  expect(profitAndLoss.expenses).toContainEqual(expect.objectContaining({ name: "Cost of Goods Sold", amount: "150.00" }));
  expect(profitAndLoss.income.map(account => account.name)).not.toContain("Other income");

  expect(balanceSheet).toMatchObject({
    totalAssets: "6720.42", totalLiabilities: "1650.67", totalEquity: "5069.75",
    resultBeforePeriod: "100.00", periodResult: "-30.25", liabilitiesAndEquity: "6720.42", difference: "0.00",
  });
  expect(balanceSheet.assets).toEqual(expect.arrayContaining([
    expect.objectContaining({ name: "Bank", amount: "5930.42" }),
    expect.objectContaining({ name: "Petty Cash", amount: "300.00" }),
    expect.objectContaining({ name: "Stock-in-Hand", amount: "250.00" }),
    expect.objectContaining({ name: "Customer", amount: "240.00" }),
  ]));
  expect(balanceSheet.liabilities).toEqual(expect.arrayContaining([
    expect.objectContaining({ name: "Supplier", amount: "400.00" }),
    expect.objectContaining({ name: "School Fee Receipts Clearing", amount: "1250.67" }),
  ]));
});

it("supports an earlier cutoff and a school-scoped, read-only report", async () => {
  const earlier = await request(app).get(endpoint).set("Authorization", admin).query({ from: prior, to: prior }).expect(200);
  expect(earlier.body.data.profitAndLoss.netResult).toBe("100.00");
  expect(earlier.body.data.balanceSheet).toMatchObject({
    totalAssets: "5100.00", resultBeforePeriod: "0.00", periodResult: "100.00", totalEquity: "5100.00", difference: "0.00",
  });
  const foreign = await request(app).get(endpoint).set("Authorization", other).query({ from, to }).expect(200);
  expect(foreign.body.data.trialBalance.rows).toEqual([]);
  expect(foreign.body.data.balanceSheet.totalAssets).toBe("0.00");
  await request(app).get(endpoint).set("Authorization", teacher).query({ from, to }).expect(403);
  await request(app).get(endpoint).set("Authorization", accountant).query({ from: to, to: prior }).expect(400);
  await request(app).get(endpoint).set("Authorization", accountant).query({ from, to: "2083/13/01" }).expect(400);
});

it("reconciles cash flow to cash and bank ledgers without counting transfers or credit transactions", async () => {
  const cashFlow = (authorization: string, start: string, end: string) =>
    request(app).get("/accounting/cash-flow").set("Authorization", authorization).query({ from: start, to: end });
  const lookup = (data: { sections: { section: string }[] }, name: string) => data.sections.find(row => row.section === name);
  const term = (await cashFlow(admin, from, to).expect(200)).body.data;
  expect(term).toMatchObject({ openingBalance: "5100.00", netChange: "1130.42", closingBalance: "6230.42", unclassifiedVouchers: [] });
  expect(lookup(term, "operating")).toMatchObject({ inflows: "1250.67", outflows: "120.25", net: "1130.42" });
  expect(lookup(term, "investing")).toMatchObject({ inflows: "0.00", outflows: "0.00", net: "0.00" });
  expect(lookup(term, "openingEntries")).toMatchObject({ net: "0.00" });

  const empty = (await cashFlow(other, from, to).expect(200)).body.data;
  expect(empty).toMatchObject({ openingBalance: "0.00", netChange: "0.00", closingBalance: "0.00", unclassifiedVouchers: [] });
  await cashFlow(teacher, from, to).expect(403);
  await cashFlow(admin, to, prior).expect(400);

  const chart = (await request(app).get("/accounting/ledgers").set("Authorization", accountant)
    .query({ asOf: to }).expect(200)).body.data;
  const bank = chart.find(ledger => ledger.name === "Bank").id;
  const openingEquity = chart.find(ledger => ledger.name === "Opening Balance Equity").id;
  const post = async (path: string, data: object) =>
    (await request(app).post(path).set("Authorization", accountant).send(data).expect(201)).body.data;
  const equipment = await post("/accounting/ledgers", { code: "1500", name: "Equipment", group: "FIXED_ASSETS" });
  const capital = await post("/accounting/ledgers", { code: "3100", name: "Contributed Capital", group: "CAPITAL_ACCOUNT" });
  const liability = await post("/accounting/ledgers", { code: "2200", name: "Other Liability", group: "CURRENT_LIABILITIES" });
  const postingDate = addDaysBS(to, 1);
  const voucher = (data: object) => post("/accounting/journals", {
    postingDate, narration: "Cash flow fixture", requestKey: randomUUID(), ...data,
  });
  await voucher({ kind: "PAYMENT", fromLedgerId: bank, toLedgerId: equipment.id, amount: "112.34" });
  await voucher({ kind: "RECEIPT", fromLedgerId: capital.id, toLedgerId: bank, amount: "85.67" });
  await voucher({ kind: "RECEIPT", fromLedgerId: liability.id, toLedgerId: bank, amount: "10.12" });
  await voucher({ kind: "JOURNAL", lines: [
    { ledgerId: bank, debit: "20.11", credit: "0" },
    { ledgerId: openingEquity, debit: "0", credit: "20.11" },
  ] });
  const next = (await cashFlow(accountant, postingDate, postingDate).expect(200)).body.data;
  expect(next).toMatchObject({ openingBalance: "6230.42", netChange: "2.56", closingBalance: "6232.98" });
  expect(lookup(next, "investing")).toMatchObject({ net: "-112.34" });
  expect(lookup(next, "financing")).toMatchObject({ net: "85.67" });
  expect(lookup(next, "openingEntries")).toMatchObject({ net: "20.11" });
  expect(next.unclassifiedVouchers).toMatchObject([{ date: postingDate, amount: "10.12" }]);
  const balance = (await request(app).get(endpoint).set("Authorization", admin)
    .query({ from: postingDate, to: postingDate }).expect(200)).body.data.balanceSheet;
  expect(balance.assets).toEqual(expect.arrayContaining([
    expect.objectContaining({ name: "Bank", amount: "5932.98" }),
    expect.objectContaining({ name: "Petty Cash", amount: "300.00" }),
  ]));
});
