import { Prisma } from "@prisma/client";
import { randomUUID } from "node:crypto";
import request from "supertest";
import {
  app, authHeader, cleanDatabase, createTestFeeCategory, createTestUser, disconnectDatabase, loginAs, fixturePrisma, seedSchoolContext,
} from "../helpers";

let accountant: string;
let admin: string;
let otherAccountant: string;
let otherAdmin: string;
let teacher: string;

beforeAll(async () => {
  await cleanDatabase();
  const school = await seedSchoolContext({ schoolCode: "ACC", adminEmail: "admin@accounting.test" });
  const other = await seedSchoolContext({ schoolCode: "OTH", adminEmail: "other@accounting.test" });
  await createTestUser(other.school.id, "ACCOUNTANT", { email: "other-accountant@accounting.test" });
  await createTestUser(school.school.id, "ACCOUNTANT", { email: "accountant@accounting.test" });
  await createTestUser(school.school.id, "TEACHER", { email: "teacher@accounting.test" });
  accountant = authHeader((await loginAs("accountant@accounting.test")).token);
  admin = authHeader((await loginAs("admin@accounting.test")).token);
  otherAccountant = authHeader((await loginAs("other-accountant@accounting.test")).token);
  otherAdmin = authHeader((await loginAs("other@accounting.test")).token);
  teacher = authHeader((await loginAs("teacher@accounting.test")).token);
});

afterAll(async () => {
  await cleanDatabase();
  await disconnectDatabase();
});

async function starter(auth: string) {
  return request(app).post("/accounting/ledgers/starter").set("Authorization", auth).expect(201);
}

async function chart(auth: string, asOf?: string) {
  const response = await request(app).get("/accounting/ledgers").set("Authorization", auth)
    .query(asOf ? { asOf } : {}).expect(200);
  return Object.fromEntries(response.body.data.map((ledger: { name: string }) => [ledger.name, ledger]));
}

function post(auth: string, data: object) {
  return request(app).post("/accounting/journals").set("Authorization", auth)
    .send({ postingDate: "2083/08/24", requestKey: randomUUID(), ...data });
}

it("posts an opening balance, a bank expense, a petty cash transfer, and a printing expense", async () => {
  expect((await starter(accountant)).body.data.created).toBe(6);
  expect((await starter(accountant)).body.data.created).toBe(0);
  await request(app).post("/accounting/ledgers").set("Authorization", accountant)
    .send({ code: "6200", name: "Office Rent", group: "INDIRECT_EXPENSES" }).expect(201);
  const ledgers = await chart(accountant);
  const bank = ledgers.Bank.id;
  const equity = ledgers["Opening Balance Equity"].id;
  const pettyCash = ledgers["Petty Cash"].id;
  const internet = ledgers["Internet Expense"].id;
  expect(ledgers["Internet Expense"].group).toBe("INDIRECT_EXPENSES");

  const opening = await post(accountant, {
    kind: "JOURNAL", narration: "Opening bank balance",
    lines: [{ ledgerId: bank, debit: "10000", credit: "0" }, { ledgerId: equity, debit: "0", credit: "10000" }],
  }).expect(201);
  expect(opening.body.data.number).toBe(1);

  const payment = {
    kind: "PAYMENT", narration: "December internet bill", fromLedgerId: bank, toLedgerId: internet,
    amount: "3500.00", requestKey: randomUUID(),
  };
  const expense = await post(accountant, payment).expect(201);
  expect(expense.body.data.lines.map(({ ledger, debit, credit }) => [ledger.name, debit, credit]))
    .toEqual([["Internet Expense", "3500", "0"], ["Bank", "0", "3500"]]);
  expect((await post(accountant, payment).expect(200)).body.data.id).toBe(expense.body.data.id);
  await post(accountant, { ...payment, amount: "3510" }).expect(409);

  await post(accountant, { kind: "PAYMENT", narration: "Wrong voucher for transfer", fromLedgerId: bank, toLedgerId: pettyCash, amount: "2000.10" })
    .expect(400);
  const transfer = await post(accountant, {
    kind: "CONTRA", narration: "Replenish petty cash", fromLedgerId: bank, toLedgerId: pettyCash, amount: "2000.10",
  }).expect(201);
  expect(transfer.body.data.lines.map(({ ledger, debit, credit }) => [ledger.name, debit, credit]))
    .toEqual([["Petty Cash", "2000.1", "0"], ["Bank", "0", "2000.1"]]);

  const stationery = ledgers["Printing & Stationery"];
  const printing = await post(accountant, {
    kind: "PAYMENT", narration: "Printing and stationery paid from petty cash",
    fromLedgerId: pettyCash, toLedgerId: stationery.id, amount: "350.25",
  }).expect(201);
  expect(printing.body.data.lines.map(({ ledger, debit, credit }) => [ledger.name, debit, credit]))
    .toEqual([["Printing & Stationery", "350.25", "0"], ["Petty Cash", "0", "350.25"]]);

  const final = await chart(accountant, "2083/08/24");
  expect(final.Bank.balance).toBe("4499.90");
  expect(final["Petty Cash"].balance).toBe("1649.85");
  expect(final["Printing & Stationery"].balance).toBe("350.25");
  expect(final["Internet Expense"].balance).toBe("3500.00");
  expect(final["Opening Balance Equity"].balance).toBe("-10000.00");

  const list = await request(app).get("/accounting/journals").set("Authorization", accountant).expect(200);
  expect(list.body.data.journals.map(({ kind, number }) => [kind, number]))
    .toEqual([["PAYMENT", 4], ["CONTRA", 3], ["PAYMENT", 2], ["JOURNAL", 1]]);
  expect(list.body.data.journals[0].createdBy.email).toBe("accountant@accounting.test");
});

it("rejects invalid journals and keeps accounting data scoped to the school", async () => {
  await starter(accountant);
  await starter(otherAccountant);
  const own = await chart(accountant);
  const other = await chart(otherAdmin);
  const fromLedgerId = own.Bank.id;
  const ownExpense = own["Internet Expense"].id;
  const toLedgerId = other["Internet Expense"].id;
  const journalsBefore = await request(app).get("/accounting/journals").set("Authorization", accountant).expect(200);

  await post(accountant, { kind: "PAYMENT", narration: "Invalid ledger", fromLedgerId, toLedgerId, amount: "120" }).expect(400);
  await post(accountant, {
    kind: "JOURNAL", narration: "Out of balance",
    lines: [{ ledgerId: ownExpense, debit: "10.01", credit: "0" }, { ledgerId: fromLedgerId, debit: "0", credit: "10.00" }],
  }).expect(400);
  await post(accountant, { kind: "PAYMENT", narration: "Invalid day", fromLedgerId, toLedgerId: ownExpense, amount: "120", postingDate: "2083/08/32" })
    .expect(400);
  await request(app).get("/accounting/ledgers").set("Authorization", teacher).expect(403);
  const journalsAfter = await request(app).get("/accounting/journals").set("Authorization", accountant).expect(200);
  expect(journalsAfter.body.data).toEqual(journalsBefore.body.data);
  const otherJournals = await request(app).get("/accounting/journals").set("Authorization", otherAdmin).expect(200);
  expect(otherJournals.body.data.journals).toEqual([]);
});

it("credits the source ledger and debits bank on a Receipt Voucher", async () => {
  await starter(accountant);
  await request(app).post("/accounting/ledgers").set("Authorization", accountant)
    .send({ code: "4200", name: "Other Income", group: "INDIRECT_INCOME" }).expect(201);
  const before = await chart(accountant);
  const payment = {
    kind: "RECEIPT", narration: "Hall rental received", fromLedgerId: before["Other Income"].id,
    toLedgerId: before.Bank.id, amount: "500.25", requestKey: randomUUID(),
  };
  const posted = await post(accountant, payment).expect(201);
  expect(posted.body.data.kind).toBe("RECEIPT");
  expect(posted.body.data.lines.map(({ ledger, debit, credit }) => [ledger.name, debit, credit]))
    .toEqual([["Bank", "500.25", "0"], ["Other Income", "0", "500.25"]]);
  expect((await post(accountant, payment).expect(200)).body.data.id).toBe(posted.body.data.id);
  await post(accountant, { ...payment, requestKey: randomUUID(), fromLedgerId: before.Cash.id }).expect(400);
  await post(accountant, { ...payment, requestKey: randomUUID(), toLedgerId: before["Internet Expense"].id }).expect(400);
  const after = await chart(accountant);
  expect(after["Other Income"].balance).toBe("-500.25");
  const bankDelta = new Prisma.Decimal(after.Bank.balance).minus(before.Bank.balance);
  expect(bankDelta.toFixed(2)).toBe("500.25");
});

it("shows the selected date's opening, running and closing bank balances", async () => {
  const bank = (await request(app).post("/accounting/ledgers").set("Authorization", accountant)
    .send({ code: "BANK-REPORT", name: "Reporting Bank", group: "BANK_ACCOUNTS" }).expect(201)).body.data;
  const equity = (await chart(accountant))["Opening Balance Equity"];
  async function deposit(date: string, debit: string) {
    await post(accountant, {
      kind: "JOURNAL", postingDate: date, narration: "Dated test deposit",
      lines: [{ ledgerId: bank.id, debit, credit: "0" }, { ledgerId: equity.id, debit: "0", credit: debit }],
    }).expect(201);
  }
  await deposit("2083/08/23", "1000.25");
  await deposit("2083/08/24", "200.10");
  await deposit("2083/08/24", "99.65");
  await deposit("2083/08/25", "50.00");

  const statement = await request(app).get("/accounting/ledger-statement").set("Authorization", accountant)
    .query({ date: "2083/08/24", ledgerId: bank.id }).expect(200);
  expect(statement.body.data).toMatchObject({ openingBalance: "1000.25", debit: "299.75", credit: "0.00", closingBalance: "1300.00" });
  expect(statement.body.data.entries.map(({ balance }) => balance)).toEqual(["1200.35", "1300.00"]);
  expect((await chart(admin, "2083/08/24"))["Reporting Bank"].balance).toBe("1300.00");
  expect((await chart(admin))["Reporting Bank"].balance).toBe("1350.00");
});

it("gives the School Admin accounting and stock oversight without financial write access", async () => {
  for (const path of ["/accounting/ledgers", "/accounting/journals", "/inventory/catalog", "/inventory/documents"]) {
    await request(app).get(path).set("Authorization", admin).expect(200);
  }
  for (const path of ["/accounting/ledgers/starter", "/accounting/ledgers", "/accounting/journals",
    "/inventory/groups", "/inventory/categories", "/inventory/items", "/inventory/documents"]) {
    await request(app).post(path).set("Authorization", admin).expect(403);
  }
});

it("corrects an expense ledger filed under income and keeps its posted payment intact", async () => {
  const created = await request(app).post("/accounting/ledgers").set("Authorization", accountant)
    .send({ code: "6135", name: "Tea expense typo", group: "INDIRECT_INCOME" }).expect(201);
  const ledger = created.body.data;
  const accounts = await chart(accountant);
  const petty = accounts["Petty Cash"];
  const bank = accounts.Bank;
  const path = `/accounting/ledgers/${ledger.id}`;
  const edit = (data: object, auth = accountant) => request(app).patch(path).set("Authorization", auth).send(data);
  const correction = { code: "6160", name: "Tea & Refreshments", group: "INDIRECT_EXPENSES" };
  await edit({ ...correction, code: accounts["Internet Expense"].code }).expect(409);
  await edit(correction, admin).expect(403);
  await edit(correction, otherAccountant).expect(404);
  const payment = await post(accountant, {
    kind: "PAYMENT", fromLedgerId: petty.id, toLedgerId: ledger.id, narration: "Tea from petty cash", amount: "250",
  }).expect(201);
  expect((await chart(accountant))["Tea expense typo"]).toMatchObject({ group: "INDIRECT_INCOME", hasPostings: true, canEdit: true });

  const report = () => request(app).get("/accounting/financial-statements").set("Authorization", accountant)
    .query({ from: "2083/08/24", to: "2083/08/24" }).expect(200);
  const before = (await report()).body.data.profitAndLoss;
  expect(before.income).toContainEqual(expect.objectContaining({ id: ledger.id, amount: "-250.00" }));
  await edit(correction).expect(409);
  await edit({ ...correction, group: "CURRENT_ASSETS", confirmReclassification: true }).expect(409);
  await request(app).patch(`/accounting/ledgers/${bank.id}`).set("Authorization", accountant)
    .send({ code: bank.code, name: "Renamed Bank", group: bank.group }).expect(409);
  const updated = await edit({ ...correction, confirmReclassification: true }).expect(200);
  expect(updated.body.data).toEqual({ id: ledger.id, ...correction });

  const after = (await report()).body.data.profitAndLoss;
  expect(after.income.find(entry => entry.id === ledger.id)).toBeUndefined();
  expect(after.expenses).toContainEqual(expect.objectContaining({ id: ledger.id, name: correction.name, amount: "250.00" }));
  expect(after.netResult).toBe(before.netResult);
  const journal = await request(app).get("/accounting/journals").set("Authorization", accountant).expect(200);
  const posted = journal.body.data.journals.find(entry => entry.id === payment.body.data.id);
  expect(posted).toMatchObject({ id: payment.body.data.id, number: payment.body.data.number, postingDate: payment.body.data.postingDate,
    lines: [
      { ledger: { id: ledger.id, name: correction.name }, debit: "250", credit: "0" },
      { ledger: { id: petty.id }, debit: "0", credit: "250" },
    ],
  });
});

it("checks funds for payments, transfers, and journal withdrawals before posting", async () => {
  const context = await seedSchoolContext({ schoolCode: "FUNDS", adminEmail: "admin@funds.test" });
  await createTestUser(context.school.id, "ACCOUNTANT", { email: "accountant@funds.test" });
  const auth = authHeader((await loginAs("accountant@funds.test")).token);
  await starter(auth);
  const accounts = await chart(auth);
  const bank = accounts.Bank.id;
  const petty = accounts["Petty Cash"].id;
  const cash = accounts.Cash.id;
  const capital = accounts["Opening Balance Equity"].id;
  const supplier = await request(app).post("/inventory/parties").set("Authorization", auth)
    .send({ kind: "PURCHASE", name: "Funds Test Supplier" }).expect(201);
  const toLedgerId = supplier.body.data.id;
  const pay = (amount: string, postingDate = "2083/08/24") =>
    post(auth, { kind: "PAYMENT", narration: "Pay supplier", fromLedgerId: bank, toLedgerId, amount, postingDate });
  const transfer = (amount: string, fromLedgerId = bank) =>
    post(auth, { kind: "CONTRA", narration: "Fund petty cash", fromLedgerId, toLedgerId: petty, amount });
  const withdrawal = await pay("50").expect(409);
  expect(withdrawal.body.error).toContain("Insufficient funds in Bank");
  await transfer("50", cash).expect(409);
  await post(auth, {
    kind: "JOURNAL", narration: "Withdraw petty cash",
    lines: [{ ledgerId: toLedgerId, debit: "50", credit: "0" }, { ledgerId: petty, debit: "0", credit: "50" }],
  }).expect(409);
  const empty = await request(app).get("/accounting/journals").set("Authorization", auth).expect(200);
  expect(empty.body.data.journals).toEqual([]);

  await post(auth, { kind: "RECEIPT", narration: "Capital deposited", fromLedgerId: capital, toLedgerId: bank, amount: "100" }).expect(201);
  const competing = await Promise.all([pay("80"), pay("80")]);
  expect(competing.map(result => result.status).sort()).toEqual([201, 409]);
  await pay("15", "2083/08/25").expect(201);
  const backdated = await pay("10").expect(409);
  expect(backdated.body.error).toContain("2083/08/25");

  const fee = await createTestFeeCategory(context.school.id, { name: "Tuition for funds test" });
  await fixturePrisma.feeStructure.create({
    data: { academicYearId: context.year.id, gradeId: context.grade.id, feeCategoryId: fee.id, frequency: "MONTHLY", amount: 25 },
  });
  await request(app).post("/fees/payments/bulk").set("Authorization", auth).send({
    studentId: context.student.id, academicYearId: context.year.id, paymentDate: "2083/08/24", paymentMethod: "BANK",
    items: [{ feeCategoryId: fee.id, paidMonth: "Mangsir", amount: 25 }],
  }).expect(201);
  await transfer("30").expect(201);
  const after = await chart(auth, "2083/08/25");
  expect(after.Bank.balance).toBe("0.00");
  expect(after["Petty Cash"].balance).toBe("30.00");
});
