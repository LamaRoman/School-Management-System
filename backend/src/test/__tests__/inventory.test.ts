import { randomUUID } from "node:crypto";
import request from "supertest";
import { todayInNepalBS } from "../../modules/fees/payments/feeReceiptDate.service";
import { addDaysBS } from "../../modules/calendar/bsRange.service";
import { app, authHeader, cleanDatabase, createTestUser, disconnectDatabase, loginAs, fixturePrisma, seedSchoolContext } from "../helpers";

let auth: string;
let other: string;

beforeAll(async () => {
  await cleanDatabase();
  const context = await seedSchoolContext({ schoolCode: "INV", adminEmail: "admin@inventory.test" });
  const outsideSchool = await seedSchoolContext({ schoolCode: "ISO", adminEmail: "other@inventory.test" });
  await createTestUser(outsideSchool.school.id, "ACCOUNTANT", { email: "other-accountant@inventory.test" });
  await createTestUser(context.school.id, "ACCOUNTANT", { email: "accountant@inventory.test" });
  auth = authHeader((await loginAs("accountant@inventory.test")).token);
  other = authHeader((await loginAs("other-accountant@inventory.test")).token);
});

afterAll(async () => {
  await cleanDatabase();
  await disconnectDatabase();
});

async function create(url: string, data: object, authorization = auth) {
  const response = await request(app).post(url).set("Authorization", authorization).send(data).expect(201);
  return response.body.data;
}

async function catalog() {
  const response = await request(app).get("/inventory/catalog").set("Authorization", auth).expect(200);
  return response.body.data;
}

async function balances() {
  const response = await request(app).get("/accounting/ledgers").set("Authorization", auth).expect(200);
  return Object.fromEntries(response.body.data.map(({ name, balance }) => [name, balance]));
}

function post(data: object) {
  return request(app).post("/inventory/documents").set("Authorization", auth).send({
    postingDate: "2083/08/24", narration: "Synthetic stock test", requestKey: randomUUID(), ...data,
  });
}

it("posts a purchase, sale, linked debit note and linked credit note atomically", async () => {
  const group = await create("/inventory/groups", { name: "School Supplies" });
  const category = await create("/inventory/categories", { name: "Uniforms", groupId: group.id });
  const item = await create("/inventory/items", { name: "School Uniform", code: "UNI-01", unit: "piece", categoryId: category.id });
  const supplier = await create("/accounting/ledgers", { code: "2101", name: "Uniform Supplier", group: "CURRENT_LIABILITIES" });
  const customer = await create("/accounting/ledgers", { code: "1201", name: "Uniform Customer", group: "CURRENT_ASSETS" });
  const purchasePayload = {
    kind: "PURCHASE", partyLedgerId: supplier.id, externalRef: "SUP-123", requestKey: randomUUID(),
    lines: [{ itemId: item.id, quantity: "100", unitPrice: "800" }],
  };
  const purchase = (await post(purchasePayload).expect(201)).body.data;
  const lookup = async (authorization: string, externalRef: string) => {
    const response = await request(app).get("/inventory/documents").set("Authorization", authorization)
      .query({ kind: "PURCHASE", externalRef }).expect(200);
    return response.body.data.documents.map(({ id }) => id);
  };
  expect(await lookup(auth, " SUP-123 ")).toEqual([purchase.id]);
  expect(await lookup(auth, "SUP-12")).toEqual([]);
  expect(await lookup(other, "SUP-123")).toEqual([]);
  await post({ ...purchasePayload, externalRef: "sup-123", requestKey: randomUUID() }).expect(409);
  expect((await post(purchasePayload).expect(200)).body.data.id).toBe(purchase.id);
  expect(await balances()).toMatchObject({ "Stock-in-Hand": "80000.00", "Uniform Supplier": "-80000.00" });

  const sale = (await post({
    kind: "SALE", partyLedgerId: customer.id, lines: [{ itemId: item.id, quantity: "65", unitPrice: "1200" }],
  }).expect(201)).body.data;
  expect(sale.lines[0]).toMatchObject({ amount: "78000", cost: "52000" });
  expect((await catalog()).items).toContainEqual(expect.objectContaining({ id: item.id, quantity: "35", stockValue: "28000" }));

  const creditPayload = {
    kind: "CREDIT_NOTE", originalId: sale.id,
    lines: [{ originalLineId: sale.lines[0].id, quantity: "5" }],
  };
  const credit = (await post(creditPayload).expect(201)).body.data;
  expect(credit.original.id).toBe(sale.id);
  expect(credit.lines[0]).toMatchObject({ originalLineId: sale.lines[0].id, amount: "6000", cost: "4000" });

  const debit = (await post({
    kind: "DEBIT_NOTE", originalId: purchase.id,
    lines: [{ originalLineId: purchase.lines[0].id, quantity: "10" }],
  }).expect(201)).body.data;
  expect(debit.original.id).toBe(purchase.id);
  expect(debit.lines[0]).toMatchObject({ originalLineId: purchase.lines[0].id, amount: "8000", cost: "8000" });

  await post({ ...creditPayload, lines: [{ originalLineId: sale.lines[0].id, quantity: "61" }] }).expect(409);
  await post({ ...creditPayload, originalId: purchase.id }).expect(404);
  await post({ kind: "SALE", partyLedgerId: customer.id, lines: [{ itemId: item.id, quantity: "31", unitPrice: "1200" }] }).expect(409);
  await request(app).post("/inventory/items").set("Authorization", other)
    .send({ code: "BAD", name: "Foreign category", unit: "piece", categoryId: category.id }).expect(400);
  const foreign = await request(app).get("/inventory/documents").set("Authorization", other).expect(200);
  expect(foreign.body.data.documents).toEqual([]);

  const stock = (await catalog()).items.find((row: { id: string }) => row.id === item.id);
  expect(stock).toMatchObject({ quantity: "30", stockValue: "24000", category: { name: "Uniforms", group: { name: "School Supplies" } } });
  expect(await balances()).toMatchObject({
    "Stock-in-Hand": "24000.00", "Uniform Supplier": "-72000.00", "Uniform Customer": "72000.00",
    "Cost of Goods Sold": "48000.00", "Stock Sales": "-72000.00", "Purchase Return Variance": "0.00",
  });
  const journals = (await request(app).get("/accounting/journals").set("Authorization", auth).expect(200)).body.data.journals;
  expect(journals.map(({ kind }) => kind)).toEqual(["DEBIT_NOTE", "CREDIT_NOTE", "SALE", "PURCHASE"]);

  const book = await request(app).get("/accounting/day-book").set("Authorization", auth)
    .query({ date: "2083/08/24" }).expect(200);
  expect(book.body.data.totals).toEqual({
    purchases: "80000.00", purchaseReturns: "8000.00", netPurchases: "72000.00",
    sales: "78000.00", salesReturns: "6000.00", netSales: "72000.00",
  });
  expect(book.body.data.vouchers.map(({ kind }) => kind)).toEqual(["PURCHASE", "SALE", "CREDIT_NOTE", "DEBIT_NOTE"]);
  expect(book.body.data.vouchers[0].items).toContainEqual(expect.objectContaining({
    item: { name: "School Uniform", unit: "piece" }, quantity: "100", unitPrice: "800", amount: "80000",
  }));
  const unified=await request(app).get("/accounting/day-book/register").set("Authorization",auth).query({from:"2083/08/24",to:"2083/08/24"}).expect(200);
  expect(unified.body.data.totals).toEqual(book.body.data.totals);
  expect(unified.body.data.vouchers.map(({kind})=>kind)).toEqual(["DEBIT_NOTE","CREDIT_NOTE","SALE","PURCHASE"]);
  const stockSale=unified.body.data.vouchers.find(({kind})=>kind==="SALE");
  expect(stockSale).toMatchObject({amount:"78000.00",party:"Uniform Customer",items:[expect.objectContaining({item:{name:"School Uniform",unit:"piece"},quantity:"65",unitPrice:"1200"})],lines:expect.any(Array)});
  const filtered=await request(app).get("/accounting/day-book/register").set("Authorization",auth).query({from:"2083/08/24",to:"2083/08/24",kind:"SALE"}).expect(200);
  expect(filtered.body.data.vouchers).toHaveLength(1);expect(filtered.body.data.totals).toMatchObject({sales:"78000.00",purchases:"0.00"});
  const otherBook = await request(app).get("/accounting/day-book").set("Authorization", other)
    .query({ date: "2083/08/24" }).expect(200);
  expect(otherBook.body.data.vouchers).toEqual([]);

  const stockLedger = (await request(app).get("/accounting/ledgers").set("Authorization", auth).expect(200))
    .body.data.find(({ name }) => name === "Stock-in-Hand");
  const statement = await request(app).get("/accounting/ledger-statement").set("Authorization", auth)
    .query({ date: "2083/08/24", ledgerId: stockLedger.id }).expect(200);
  expect(statement.body.data).toMatchObject({ openingBalance: "0.00", closingBalance: "24000.00" });
  expect(statement.body.data.entries.map(({ balance }) => balance)).toEqual(["80000.00", "28000.00", "32000.00", "24000.00"]);
  const followingDay = await request(app).get("/accounting/ledger-statement").set("Authorization", auth)
    .query({ date: "2083/08/25", ledgerId: stockLedger.id }).expect(200);
  expect(followingDay.body.data).toMatchObject({ openingBalance: "24000.00", closingBalance: "24000.00", entries: [] });
  await request(app).get("/accounting/ledger-statement").set("Authorization", other)
    .query({ date: "2083/08/24", ledgerId: stockLedger.id }).expect(404);
});

it("values a purchase return at current weighted cost and credits the supplier at invoice cost", async () => {
  const group = await create("/inventory/groups", { name: "Books" });
  const category = await create("/inventory/categories", { name: "Textbooks", groupId: group.id });
  const item = await create("/inventory/items", { name: "Exercise Book", code: "BK-01", unit: "book", categoryId: category.id });
  const supplier = await create("/accounting/ledgers", { code: "2102", name: "Book Supplier", group: "CURRENT_LIABILITIES" });
  const buy = (unitPrice: string) => post({
    kind: "PURCHASE", partyLedgerId: supplier.id, lines: [{ itemId: item.id, quantity: "10", unitPrice }],
  }).expect(201);
  const low = (await buy("10")).body.data;
  await buy("14");
  const previous = await balances();

  const debit = (await post({
    kind: "DEBIT_NOTE", originalId: low.id, lines: [{ originalLineId: low.lines[0].id, quantity: "5" }],
  }).expect(201)).body.data;
  expect(debit.lines[0]).toMatchObject({ amount: "50", cost: "60" });
  expect((await catalog()).items).toContainEqual(expect.objectContaining({ id: item.id, quantity: "15", stockValue: "180" }));
  const after = await balances();
  expect(after["Book Supplier"]).toBe("-190.00");
  expect(Number(after["Purchase Return Variance"]) - Number(previous["Purchase Return Variance"])).toBe(10);
});

it("prevents concurrent sales from consuming the same stock", async () => {
  const group = await create("/inventory/groups", { name: "Stationery" });
  const category = await create("/inventory/categories", { name: "Pens", groupId: group.id });
  const item = await create("/inventory/items", { name: "Pen", code: "PEN-01", categoryId: category.id, unit: "piece" });
  const supplier = await create("/accounting/ledgers", { name: "Pen Supplier", code: "2103", group: "CURRENT_LIABILITIES" });
  const customer = await create("/accounting/ledgers", { name: "Pen Customer", code: "1203", group: "CURRENT_ASSETS" });
  await post({ kind: "PURCHASE", partyLedgerId: supplier.id, lines: [{ itemId: item.id, quantity: "3", unitPrice: "9.95" }] })
    .expect(201);
  const sale = { kind: "SALE", partyLedgerId: customer.id, lines: [{ itemId: item.id, quantity: "2", unitPrice: "15.50" }] };
  const posted = await Promise.all([post(sale), post(sale)]);
  expect(posted.map(result => result.status).sort()).toEqual([201, 409]);
  expect((await catalog()).items).toContainEqual(expect.objectContaining({ id: item.id, quantity: "1", stockValue: "9.95" }));
  expect(await balances()).toMatchObject({ "Pen Customer": "31.00" });
});

it("posts optional VAT under Duties and Taxes and reverses the original amounts on returns", async () => {
  const group = await create("/inventory/groups", { name: "Classroom Supplies" });
  const category = await create("/inventory/categories", { name: "Classroom", groupId: group.id });
  const item = await create("/inventory/items", { name: "Marker", code: "VAT-01", categoryId: category.id, unit: "piece" });
  const untaxed = await create("/inventory/items", { name: "Sample Book", code: "VAT-02", categoryId: category.id, unit: "piece" });
  const supplier = await create("/accounting/ledgers", { name: "VAT Supplier", code: "2104", group: "CURRENT_LIABILITIES" });
  const customer = await create("/accounting/ledgers", { name: "VAT Customer", code: "1204", group: "CURRENT_ASSETS" });
  const buy = (data: object) => ({
    kind: "PURCHASE", partyLedgerId: supplier.id, lines: [{ itemId: item.id, quantity: "3", unitPrice: "100.03", ...data }],
  });
  const plain = (await post(buy({})).expect(201)).body.data;
  expect(plain).toMatchObject({ total: "300.09", vatAmount: "0" });
  expect(await balances()).not.toHaveProperty("Input VAT");

  await post(buy({ vatRate: "13", vatAmount: "39.01" })).expect(400);
  const purchase = await create("/inventory/documents/with-vat", {
    ...buy({ vatRate: "13" }), postingDate: "2083/08/24", narration: "VAT supplier invoice", requestKey: randomUUID(),
    lines: [
      { itemId: item.id, quantity: "3", unitPrice: "100.03", vatRate: "13" },
      { itemId: untaxed.id, quantity: "1", unitPrice: "10" },
    ],
  });
  expect(purchase).toMatchObject({ total: "349.1", vatAmount: "39.01" });
  expect(purchase.lines[0]).toMatchObject({ vatRate: "13", vatAmount: "39.01" });
  expect(purchase.lines[1]).toMatchObject({ amount: "10", vatAmount: "0" });

  const salePayload = {
    kind: "SALE", partyLedgerId: customer.id, requestKey: randomUUID(),
    lines: [{ itemId: item.id, quantity: "2", unitPrice: "150.05", vatRate: "13" }],
  };
  const sale = (await post(salePayload).expect(201)).body.data;
  expect(sale).toMatchObject({ total: "339.11", vatAmount: "39.01" });
  await post(salePayload).expect(200);
  await post({ ...salePayload, lines: [{ ...salePayload.lines[0], vatRate: "12" }] }).expect(409);

  const debit = (await post({
    kind: "DEBIT_NOTE", originalId: purchase.id, lines: [{ originalLineId: purchase.lines[0].id, quantity: "1" }],
  }).expect(201)).body.data;
  expect(debit).toMatchObject({ total: "113.03", vatAmount: "13", lines: [{ vatRate: "13" }] });

  const credit = () => post({
    kind: "CREDIT_NOTE", originalId: sale.id, lines: [{ originalLineId: sale.lines[0].id, quantity: "1" }],
  }).expect(201);
  expect((await credit()).body.data).toMatchObject({ total: "169.56", vatAmount: "19.51" });

  const chart = (await request(app).get("/accounting/ledgers").set("Authorization", auth).expect(200)).body.data;
  expect(chart).toEqual(expect.arrayContaining([
    expect.objectContaining({ group: "DUTIES_AND_TAXES", name: "Input VAT", balance: "26.01" }),
    expect.objectContaining({ group: "DUTIES_AND_TAXES", name: "Output VAT", balance: "-19.50" }),
  ]));
  const statements = (await request(app).get("/accounting/financial-statements").set("Authorization", auth)
    .query({ from: "2083/08/24", to: "2083/08/24" }).expect(200)).body.data;
  expect(statements.trialBalance.difference).toBe("0.00");
  expect(statements.balanceSheet.difference).toBe("0.00");
  expect(statements.balanceSheet.assets).toContainEqual(expect.objectContaining({ name: "Input VAT", amount: "26.01" }));
  expect(statements.balanceSheet.liabilities).toContainEqual(expect.objectContaining({ name: "Output VAT", amount: "19.50" }));

  expect((await credit()).body.data).toMatchObject({ total: "169.55", vatAmount: "19.5" });
  expect(await balances()).toMatchObject({ "VAT Supplier": "-536.16", "VAT Customer": "0.00", "Output VAT": "0.00" });
  expect((await catalog()).items).toContainEqual(expect.objectContaining({ id: item.id, quantity: "5", stockValue: "500.15" }));
});

it("reports VAT cash movements when paid while keeping unpaid VAT invoices out of cash flow", async () => {
  const bank = (await create("/accounting/ledgers", { name: "Bank", code: "1100", group: "BANK_ACCOUNTS" })).id;
  const group = await create("/inventory/groups", { name: "Cash Flow Supplies" });
  const category = await create("/inventory/categories", { name: "Cash Flow Items", groupId: group.id });
  const item = await create("/inventory/items", { name: "Notebook", code: "CF-VAT", categoryId: category.id, unit: "piece" });
  const supplier = await create("/accounting/ledgers", { name: "Cash Flow Supplier", code: "2105", group: "CURRENT_LIABILITIES" });
  const customer = await create("/accounting/ledgers", { name: "Cash Flow Customer", code: "1205", group: "CURRENT_ASSETS" });
  await post({
    kind: "PURCHASE", partyLedgerId: supplier.id, lines: [{ itemId: item.id, quantity: "2", unitPrice: "45", vatAmount: "11.70" }],
  }).expect(201);
  await post({
    kind: "SALE", partyLedgerId: customer.id, lines: [{ itemId: item.id, quantity: "2", unitPrice: "100", vatRate: "13" }],
  }).expect(201);

  const cashFlow = async (date: string) =>
    (await request(app).get("/accounting/cash-flow").set("Authorization", auth).query({ from: date, to: date }).expect(200)).body.data;
  expect(await cashFlow("2083/08/24")).toMatchObject({ netChange: "0.00", closingBalance: "0.00" });

  const ledgers = (await request(app).get("/accounting/ledgers").set("Authorization", auth).expect(200)).body.data;
  const ledger = (name: string) => ledgers.find(entry => entry.name === name).id;
  const inputVAT = ledger("Input VAT");
  const outputVAT = ledger("Output VAT");
  const settle = (narration: string, data: object) => create("/accounting/journals", {
    postingDate: "2083/08/25", narration, requestKey: randomUUID(), ...data,
  });
  await settle("Apply input VAT credit", { kind: "JOURNAL", lines: [
    { ledgerId: outputVAT, debit: "11.70", credit: "0" },
    { ledgerId: inputVAT, debit: "0", credit: "11.70" },
  ] });
  await settle("Collect customer invoice", { kind: "RECEIPT", fromLedgerId: customer.id, toLedgerId: bank, amount: "226" });
  await settle("Pay supplier invoice", { kind: "PAYMENT", fromLedgerId: bank, toLedgerId: supplier.id, amount: "101.70" });
  await settle("Remit net VAT", { kind: "PAYMENT", fromLedgerId: bank, toLedgerId: outputVAT, amount: "14.30" });

  const paid = await cashFlow("2083/08/25");
  expect(paid).toMatchObject({ openingBalance: "0.00", netChange: "110.00", closingBalance: "110.00" });
  expect(paid.sections).toEqual(expect.arrayContaining([
    { section: "operating", inflows: "0.00", outflows: "14.30", net: "-14.30" },
    { section: "unclassified", inflows: "226.00", outflows: "101.70", net: "124.30" },
  ]));
  expect(paid.unclassifiedVouchers).toMatchObject([{ amount: "226.00" }, { amount: "-101.70" }]);
  expect(await balances()).toMatchObject({ Bank: "110.00", "Cash Flow Supplier": "0.00", "Cash Flow Customer": "0.00" });
});

it("uses unclassified stock on invoices and lets the accountant organize it later", async () => {
  const school = await seedSchoolContext({ schoolCode: "ORG", adminEmail: "admin@inventory-organization.test" });
  await createTestUser(school.school.id, "ACCOUNTANT", { email: "accountant@inventory-organization.test" });
  const accountant = authHeader((await loginAs("accountant@inventory-organization.test")).token);
  const admin = authHeader((await loginAs("admin@inventory-organization.test")).token);
  const item = await create("/inventory/items", { code: "ORG-01", name: "Exercise Book", unit: "piece" }, accountant);
  expect(item).toMatchObject({ group: null, category: null, quantity: "0", stockValue: "0" });
  const supplier = await create("/accounting/ledgers", {
    code: "2110", name: "Organization Supplier", group: "CURRENT_LIABILITIES",
  }, accountant);
  const purchase = await create("/inventory/documents", {
    kind: "PURCHASE", postingDate: "2083/08/24", narration: "Buy unclassified books", requestKey: randomUUID(),
    partyLedgerId: supplier.id, lines: [{ itemId: item.id, quantity: "5", unitPrice: "25.50" }],
  }, accountant);
  expect(purchase.lines[0]).toMatchObject({ item: { id: item.id }, quantity: "5", amount: "127.5" });

  const group = await create("/inventory/groups", { name: "School supplies" }, accountant);
  const category = await create("/inventory/categories", { groupId: group.id, name: "Books" }, accountant);
  const otherGroup = await create("/inventory/groups", { name: "Sports" }, accountant);
  const foreignGroup = await create("/inventory/groups", { name: "Foreign group" }, other);
  const classify = (payload: object, token = accountant) => request(app)
    .patch(`/inventory/items/${item.id}/classification`).set("Authorization", token).send(payload);
  await classify({ groupId: group.id }, admin).expect(403);
  await classify({ groupId: foreignGroup.id }).expect(400);
  await classify({ groupId: foreignGroup.id }, other).expect(404);
  await classify({ groupId: otherGroup.id, categoryId: category.id }).expect(400);
  const grouped = await classify({ groupId: group.id }).expect(200);
  expect(grouped.body.data).toMatchObject({ id: item.id, group: { id: group.id }, category: null, quantity: "5", stockValue: "127.5" });
  const categorized = await classify({ categoryId: category.id }).expect(200);
  expect(categorized.body.data).toMatchObject({ id: item.id, group: { id: group.id }, category: { id: category.id }, quantity: "5", stockValue: "127.5" });
  const cleared = await classify({ groupId: null, categoryId: null }).expect(200);
  expect(cleared.body.data).toMatchObject({ id: item.id, group: null, category: null, quantity: "5", stockValue: "127.5" });

  const documents = await request(app).get("/inventory/documents").set("Authorization", accountant).expect(200);
  expect(documents.body.data.documents).toEqual([purchase]);
  const ledger = await request(app).get("/accounting/ledgers").set("Authorization", accountant).expect(200);
  expect(ledger.body.data).toContainEqual(expect.objectContaining({ name: "Stock-in-Hand", balance: "127.50" }));

  // Simulate an invoice posted before names were stored on documents.
  await fixturePrisma.stockDocument.update({ where: { id: purchase.id }, data: { partyName: null } });
  await fixturePrisma.stockDocumentLine.update({ where: { id: purchase.lines[0].id }, data: { itemName: null } });
  const renamed = await request(app).patch(`/inventory/items/${item.id}`).set("Authorization", accountant)
    .send({ name: "Exercise Book A5", categoryId: category.id }).expect(200);
  expect(renamed.body.data).toMatchObject({
    id: item.id, name: "Exercise Book A5", quantity: "5", stockValue: "127.5",
    group: { id: group.id }, category: { id: category.id },
  });
  const nameOnly = await request(app).patch(`/inventory/items/${item.id}`).set("Authorization", accountant)
    .send({ name: "A5 Exercise Book" }).expect(200);
  expect(nameOnly.body.data).toMatchObject({ name: "A5 Exercise Book", category: { id: category.id } });
  await request(app).patch(`/inventory/items/${item.id}`).set("Authorization", other)
    .send({ name: "Other school" }).expect(404);
  await request(app).patch(`/accounting/ledgers/${supplier.id}`).set("Authorization", accountant)
    .send({ code: supplier.code, name: "New Supplier Name", group: supplier.group }).expect(200);

  const history = async () => (await request(app).get("/inventory/documents").set("Authorization", accountant).expect(200)).body.data.documents;
  expect(await history()).toEqual([purchase]);
  const dayBook = await request(app).get("/accounting/day-book").query({ date: "2083/08/24" }).set("Authorization", accountant).expect(200);
  expect(dayBook.body.data.vouchers[0]).toMatchObject({
    party: supplier.name, items: [{ item: { name: "Exercise Book" } }],
  });
  const newPurchase = await create("/inventory/documents", {
    kind: "PURCHASE", postingDate: "2083/08/24", narration: "Buy renamed stock", requestKey: randomUUID(),
    partyLedgerId: supplier.id, lines: [{ itemId: item.id, quantity: "1", unitPrice: "25.50" }],
  }, accountant);
  expect(newPurchase).toMatchObject({ partyLedger: { name: "New Supplier Name" }, lines: [{ item: { name: "A5 Exercise Book" } }] });
});

it("records existing stock with its cost and fixes an old number entered as the unit", async () => {
  const school = await seedSchoolContext({ schoolCode: "OPEN", adminEmail: "admin@stock-opening.test" });
  await createTestUser(school.school.id, "ACCOUNTANT", { email: "accountant@stock-opening.test" });
  const accountant = authHeader((await loginAs("accountant@stock-opening.test")).token);
  const today = todayInNepalBS();
  await request(app).post("/inventory/items").set("Authorization", accountant)
    .send({ code: "NUM", name: "Numeric unit", unit: "500" }).expect(400);
  const legacy = await fixturePrisma.stockItem.create({
    data: { schoolId: school.school.id, code: "1123", name: "Pants", unit: "500" },
  });
  const opening = () => request(app).post(`/inventory/items/${legacy.id}/opening-stock`).set("Authorization", accountant)
    .send({ quantity: "500", unitCost: "300.25", unit: "piece" });
  const attempts = await Promise.all([opening(), opening()]);
  expect(attempts.map(response => response.status).sort()).toEqual([201, 409]);
  expect(attempts.find(response => response.status === 201).body.data).toMatchObject({
    id: legacy.id, unit: "piece", quantity: "500", stockValue: "150125", openingDate: today, canSetOpening: false,
  });

  const item = await create("/inventory/items", { code: "PEN-OPEN", name: "Pen" }, accountant);
  expect(item).toMatchObject({ quantity: "0", unit: null });
  const initial = await create(`/inventory/items/${item.id}/opening-stock`, {
    unit: "piece", quantity: "25", unitCost: "0",
  }, accountant);
  expect(initial).toMatchObject({ quantity: "25", stockValue: "0", openingDate: today, canSetOpening: false });
  const journals = await request(app).get("/accounting/journals").set("Authorization", accountant).expect(200);
  expect(journals.body.data.journals).toHaveLength(1);
  expect(journals.body.data.journals[0]).toMatchObject({
    kind: "JOURNAL", postingDate: today,
    lines: [
      { ledger: { name: "Stock-in-Hand" }, debit: "150125", credit: "0" },
      { ledger: { name: "Opening Balance Equity" }, debit: "0", credit: "150125" },
    ],
  });
  const customer = await create("/accounting/ledgers", { code: "1220", name: "Opening Stock Customer", group: "CURRENT_ASSETS" }, accountant);
  const sale = (date: string) => request(app).post("/inventory/documents").set("Authorization", accountant).send({
    kind: "SALE", postingDate: date, narration: "Sell from opening stock", requestKey: randomUUID(), partyLedgerId: customer.id,
    lines: [{ itemId: legacy.id, quantity: "3", unitPrice: "500" }],
  });
  await sale(addDaysBS(today, -1)).expect(409);
  const sold = await sale(today).expect(201);
  expect(sold.body.data.lines[0]).toMatchObject({ quantity: "3", cost: "900.75" });
  const catalog = await request(app).get("/inventory/catalog").set("Authorization", accountant).expect(200);
  expect(catalog.body.data.items).toContainEqual(expect.objectContaining({
    id: legacy.id, unit: "piece", quantity: "497", stockValue: "149224.25",
  }));
});

it("reports supplier and customer balances after returns and partial settlements", async () => {
  const school = await seedSchoolContext({ schoolCode: "BILLS", adminEmail: "admin@bills.test" });
  await createTestUser(school.school.id, "ACCOUNTANT", { email: "accountant@bills.test" });
  const accountant = authHeader((await loginAs("accountant@bills.test")).token);
  const admin = authHeader((await loginAs("admin@bills.test")).token);
  const item = await create("/inventory/items", { code: "BL-PANTS", name: "Pants", unit: "piece" }, accountant);
  const supplier = await create("/accounting/ledgers", { code: "2115", name: "Uniform Supplier", group: "CURRENT_LIABILITIES" }, accountant);
  const customer = await create("/accounting/ledgers", { code: "1215", name: "School Store Customer", group: "CURRENT_ASSETS" }, accountant);
  const assets = await create("/accounting/ledgers", { code: "1220", name: "Unrelated asset", group: "CURRENT_ASSETS" }, accountant);
  await create("/accounting/ledgers/starter", {}, accountant);
  const chart = await request(app).get("/accounting/ledgers").set("Authorization", accountant).expect(200);
  const bank = chart.body.data.find(account => account.name === "Bank");
  const equity = chart.body.data.find(account => account.name === "Opening Balance Equity");
  const trade = (postingDate: string, data: object) => create("/inventory/documents", {
    postingDate, narration: "Bills test", requestKey: randomUUID(), ...data,
  }, accountant);
  const voucher = (postingDate: string, data: object) => create("/accounting/journals", {
    postingDate, narration: "Bills test voucher", requestKey: randomUUID(), ...data,
  }, accountant);
  const firstDay = "2083/08/24";
  const returnsDay = "2083/08/25";
  const paymentDay = "2083/08/26";
  const purchase = await trade(firstDay, {
    kind: "PURCHASE", partyLedgerId: supplier.id, externalRef: "SUP-104",
    lines: [{ itemId: item.id, quantity: "50", unitPrice: "300" }],
  });
  const sale = await trade(firstDay, {
    kind: "SALE", partyLedgerId: customer.id, externalRef: "ORDER-10",
    lines: [{ itemId: item.id, quantity: "10", unitPrice: "500" }],
  });
  await trade(returnsDay, {
    kind: "DEBIT_NOTE", originalId: purchase.id, lines: [{ originalLineId: purchase.lines[0].id, quantity: "5" }],
  });
  await trade(returnsDay, {
    kind: "CREDIT_NOTE", originalId: sale.id, lines: [{ originalLineId: sale.lines[0].id, quantity: "2" }],
  });
  await voucher(firstDay, {
    kind: "JOURNAL",
    lines: [{ ledgerId: bank.id, debit: "10000", credit: "0" }, { ledgerId: equity.id, debit: "0", credit: "10000" }],
  });
  await voucher(firstDay, { kind: "PAYMENT", fromLedgerId: bank.id, toLedgerId: assets.id, amount: "700" });
  await voucher(paymentDay, { kind: "PAYMENT", fromLedgerId: bank.id, toLedgerId: supplier.id, amount: "4000" });
  await voucher(paymentDay, { kind: "RECEIPT", fromLedgerId: customer.id, toLedgerId: bank.id, amount: "2000" });

  const get = async (asOf: string, token = admin) =>
    (await request(app).get("/accounting/bills").query({ asOf }).set("Authorization", token).expect(200)).body.data;
  expect(await get(firstDay)).toMatchObject({
    payable: { totalDue: "15000.00" }, receivable: { totalDue: "5000.00" },
  });
  expect(await get(returnsDay)).toMatchObject({
    payable: { totalDue: "13500.00" }, receivable: { totalDue: "4000.00" },
  });
  expect(await get(paymentDay)).toEqual({
    payable: { totalDue: "9500.00", totalCredit: "0.00", parties: [{ id: supplier.id, code: supplier.code, name: supplier.name, due: "9500.00", credit: "0.00" }] },
    receivable: { totalDue: "2000.00", totalCredit: "0.00", parties: [{ id: customer.id, code: customer.code, name: customer.name, due: "2000.00", credit: "0.00" }] },
  });
  const detail = (ledgerId: string, side: string, token = accountant) => request(app)
    .get("/accounting/bills/activity").query({ ledgerId, side, asOf: paymentDay }).set("Authorization", token);
  const purchases = await detail(supplier.id, "payable").expect(200);
  expect(purchases.body.data.entries).toMatchObject([
    { kind: "PAYMENT", decrease: "4000.00" },
    { kind: "DEBIT_NOTE", decrease: "1500.00" },
    { kind: "PURCHASE", reference: "SUP-104", increase: "15000.00" },
  ]);
  const sales = await detail(customer.id, "receivable").expect(200);
  expect(sales.body.data.entries).toMatchObject([
    { kind: "RECEIPT", decrease: "2000.00" },
    { kind: "CREDIT_NOTE", decrease: "1000.00" },
    { kind: "SALE", reference: "ORDER-10", increase: "5000.00" },
  ]);

  await voucher(paymentDay, { kind: "RECEIPT", fromLedgerId: customer.id, toLedgerId: bank.id, amount: "2050" });
  expect((await get(paymentDay)).receivable).toMatchObject({ totalDue: "0.00", totalCredit: "50.00" });
  expect((await get(paymentDay, other)).payable.parties).not.toContainEqual(expect.objectContaining({ id: supplier.id }));
  await detail(supplier.id, "payable", other).expect(404);
});

it("creates suppliers and customers for invoices under their sundry groups", async () => {
  const school = await seedSchoolContext({ schoolCode: "PARTY", adminEmail: "admin@stock-party.test" });
  await createTestUser(school.school.id, "ACCOUNTANT", { email: "accountant@stock-party.test" });
  const accountant = authHeader((await loginAs("accountant@stock-party.test")).token);
  const admin = authHeader((await loginAs("admin@stock-party.test")).token);
  const parties = "/inventory/parties";
  const supplier = await create(parties, { kind: "PURCHASE", name: "Uniform supplier" }, accountant);
  const customer = await create(parties, { kind: "SALE", name: "Uniform customer" }, accountant);
  expect(supplier).toMatchObject({ code: "SUP-001", group: "SUNDRY_CREDITORS" });
  expect(customer).toMatchObject({ code: "CUS-001", group: "SUNDRY_DEBTORS" });
  await request(app).post(parties).set("Authorization", accountant)
    .send({ kind: "PURCHASE", name: " UNIFORM SUPPLIER " }).expect(409);
  await request(app).post(parties).set("Authorization", admin)
    .send({ kind: "SALE", name: "Admin customer" }).expect(403);

  const item = await create("/inventory/items", { code: "PARTY-PANT", name: "Pants", unit: "piece" }, accountant);
  const date = "2083/08/24";
  const trade = (data: object) => request(app).post("/inventory/documents").set("Authorization", accountant)
    .send({ postingDate: date, requestKey: randomUUID(), narration: "Invoice for new trade party", ...data });
  const buy = { kind: "PURCHASE", lines: [{ itemId: item.id, quantity: "50", unitPrice: "300" }] };
  const sell = { kind: "SALE", lines: [{ itemId: item.id, quantity: "10", unitPrice: "500" }] };
  await trade({ ...buy, partyLedgerId: customer.id }).expect(400);
  await trade({ ...sell, partyLedgerId: supplier.id }).expect(400);
  await trade({ ...buy, partyLedgerId: supplier.id }).expect(201);
  await trade({ ...sell, partyLedgerId: customer.id }).expect(201);
  const report = await request(app).get("/accounting/financial-statements").query({ from: date, to: date })
    .set("Authorization", admin).expect(200);
  expect(report.body.data.balanceSheet).toMatchObject({ totalAssets: "17000.00", totalLiabilities: "15000.00", difference: "0.00" });
  expect(report.body.data.profitAndLoss).toMatchObject({ totalIncome: "5000.00", totalExpenses: "3000.00" });
  const bills = await request(app).get("/accounting/bills").query({ asOf: date }).set("Authorization", admin).expect(200);
  expect(bills.body.data).toMatchObject({
    payable: { totalDue: "15000.00", parties: [{ id: supplier.id }] },
    receivable: { totalDue: "5000.00", parties: [{ id: customer.id }] },
  });

  await create("/accounting/ledgers/starter", {}, accountant);
  const chart = await request(app).get("/accounting/ledgers").set("Authorization", accountant).expect(200);
  const bank = chart.body.data.find(ledger => ledger.name === "Bank");
  const opening = chart.body.data.find(ledger => ledger.name === "Opening Balance Equity");
  await create("/accounting/journals", {
    kind: "JOURNAL", postingDate: addDaysBS(date, -1), narration: "Opening bank balance", requestKey: randomUUID(),
    lines: [{ ledgerId: bank.id, debit: "1000", credit: "0" }, { ledgerId: opening.id, debit: "0", credit: "1000" }],
  }, accountant);
  const cashVoucher = { postingDate: date, narration: "Settle trade balance", requestKey: randomUUID() };
  await create("/accounting/journals", { ...cashVoucher, kind: "PAYMENT", fromLedgerId: bank.id, toLedgerId: supplier.id, amount: "1000" }, accountant);
  await create("/accounting/journals", { ...cashVoucher, requestKey: randomUUID(), kind: "RECEIPT", fromLedgerId: customer.id, toLedgerId: bank.id, amount: "500" }, accountant);
  const cashFlow = await request(app).get("/accounting/cash-flow").query({ from: date, to: date }).set("Authorization", admin).expect(200);
  expect(cashFlow.body.data.sections).toContainEqual({ section: "operating", inflows: "500.00", outflows: "1000.00", net: "-500.00" });
  expect(cashFlow.body.data.unclassifiedVouchers).toEqual([]);
});


it("sets a new item’s quantity and optional unit from its purchase invoice", async () => {
  const item = await create("/inventory/items", { code: "FIRST-BUY", name: "Purchase-only pants" });
  expect(item).toMatchObject({ unit: null, quantity: "0", stockValue: "0" });
  await request(app).post("/inventory/items").set("Authorization", auth).send({
    code: "WRONG-START", name: "Opening test", opening: { quantity: "50", unitCost: "100" },
  }).expect(400);

  const supplier = await create("/inventory/parties", { kind: "PURCHASE", name: "First Purchase Supplier" });
  const line = { itemId: item.id, quantity: "50", unitPrice: "100" };
  const buy = (unit?: string) => post({ kind: "PURCHASE", partyLedgerId: supplier.id, lines: [{ ...line, unit }] });
  await buy("500").expect(400);
  const purchase = (await buy("piece").expect(201)).body.data;
  expect(purchase).toMatchObject({ total: "5000", lines: [{ quantity: "50", item: { unit: "piece" } }] });
  expect((await catalog()).items).toContainEqual(expect.objectContaining({ id: item.id, unit: "piece", quantity: "50", stockValue: "5000" }));
  await buy("box").expect(409);
  expect((await catalog()).items).toContainEqual(expect.objectContaining({ id: item.id, unit: "piece", quantity: "50", stockValue: "5000" }));

  const unitless = await create("/inventory/items", { code: "NO-UNIT", name: "Unitless item" });
  const invoice = await post({ kind: "PURCHASE", partyLedgerId: supplier.id, lines: [{ ...line, itemId: unitless.id }] }).expect(201);
  expect(invoice.body.data.lines[0]).toMatchObject({ quantity: "50", item: { unit: null } });
});

it("rolls back an unfunded purchase and posts a partial sale receipt just once", async () => {
  const cash = await create("/accounting/ledgers", { name: "Shop cash", code: "1098", group: "CASH_IN_HAND" });
  const vendor = await create("/accounting/ledgers", { name: "Shop vendor", code: "2198", group: "CURRENT_LIABILITIES" });
  const buyer = await create("/accounting/ledgers", { name: "Shop buyer", code: "1298", group: "CURRENT_ASSETS" });
  const item = await create("/inventory/items", { code: "PENS", name: "Shop pens" });
  const entry = (body: object) => request(app).post("/inventory/entries").set("Authorization", auth).send({
    postingDate: "2083/08/24", documentDate: "2083/08/23", narration: "Shop register", ...body,
  });
  const purchase = { kind: "PURCHASE", partyLedgerId: vendor.id, externalRef: "Bill-50", requestKey: randomUUID(),
    lines: [{ itemId: item.id, quantity: "5", unitPrice: "10" }] };
  const settlement = { ledgerId: cash.id, amount: "5" };
  await entry({ ...purchase, externalRef: "" }).expect(400);
  await entry({ ...purchase, settlement }).expect(409);
  expect((await catalog()).items).toContainEqual(expect.objectContaining({ id: item.id, quantity: "0" }));
  await entry(purchase).expect(201);
  const sale = { ...purchase, kind: "SALE", partyLedgerId: buyer.id, settlement, requestKey: randomUUID() };
  const response = await entry(sale).expect(201);
  expect(response.body.data.settlement).toMatchObject({ kind: "RECEIPT", lines: [{ debit: "5" }] });
  await entry(sale).expect(200);
  expect(await balances()).toMatchObject({ "Shop cash": "5.00", "Shop buyer": "45.00", "Shop vendor": "-50.00" });
  const { id, journal } = response.body.data;
  expect(journal.fiscalRef).toMatch(/^SAL-2083-[0-9]{6}$/);
  const settle = (key: string, amount: string) => request(app).post("/inventory/documents/" + id + "/settlements")
    .set("Authorization", auth).send({ ledgerId: cash.id, amount, postingDate: "2083/08/25", requestKey: key, kind: "RECEIPT" });
  const key = randomUUID();
  await settle(key, "45").expect(200);
  await settle(key, "45").expect(200);
  await settle(randomUUID(), "1").expect(409);
  const docs = await request(app).get("/inventory/documents").query({ fiscalRef: journal.fiscalRef }).set("Authorization", auth).expect(200);
  expect(docs.body.data.documents).toMatchObject([{ id, linkedBalance: "0.00" }]);
  expect(await balances()).toMatchObject({ "Shop cash": "50.00", "Shop buyer": "0.00" });
});

it("protects bill attachments and prorates discounted net amounts and VAT on return", async () => {
  const supplier = await create("/accounting/ledgers", { name: "Evidence vendor", code: "2197", group: "CURRENT_LIABILITIES" });
  const item = await create("/inventory/items", { code: "EVD", name: "Evidence test" });
  const bytes = Buffer.from("%PDF-1.4\n%%EOF");
  const input = { kind: "PURCHASE", partyLedgerId: supplier.id, partyPan: "123456789",
    lines: [{ itemId: item.id, quantity: "2", unitPrice: "50", discount: "10", vatRate: "10" }] };
  await post({ ...input, evidence: "data:application/pdf;base64,AAAA" }).expect(400);
  const { body: { data } } = await post({ ...input, evidence: "data:application/pdf;base64," + bytes.toString("base64") }).expect(201);
  expect(data).toMatchObject({ total: "99", evidenceType: "pdf", partyPan: "123456789" });
  expect(data.evidence).toBeUndefined();
  const path = "/inventory/documents/" + data.id + "/evidence";
  const download = await request(app).get(path).set("Authorization", auth)
    .expect("Cache-Control", "private, no-store")
    .expect("Content-Type", "application/octet-stream")
    .expect("Content-Disposition", 'attachment; filename="supporting-document.pdf"')
    .expect(200);
  expect(download.body).toEqual(bytes);
  await request(app).get(path).set("Authorization", other).expect(404);
  const result = await post({ kind: "DEBIT_NOTE", originalId: data.id, lines: [{ originalLineId: data.lines[0].id, quantity: "1" }] }).expect(201);
  expect(result.body.data).toMatchObject({ total: "49.5", vatAmount: "4.5", lines: [{ discount: "5" }] });
});

it("lists paper references for the selected party and settles them from payment and receipt vouchers without creating a new stock document", async () => {
  const school = await seedSchoolContext({ schoolCode: "BWF", adminEmail: "admin@billwise.test" });
  await createTestUser(school.school.id, "ACCOUNTANT", { email: "accountant@billwise.test" });
  await createTestUser(school.school.id, "TEACHER", { email: "teacher@billwise.test" });
  const accountant = authHeader((await loginAs("accountant@billwise.test")).token);
  const admin = authHeader((await loginAs("admin@billwise.test")).token);
  const teacher = authHeader((await loginAs("teacher@billwise.test")).token);
  const item = await create("/inventory/items", { code: "BWF-NB", name: "Notebook", unit: "piece" }, accountant);
  const supplier = await create("/inventory/parties", { kind: "PURCHASE", name: "Himalayan Stationery" }, accountant);
  const otherSupplier = await create("/inventory/parties", { kind: "PURCHASE", name: "Other Stationery" }, accountant);
  const customer = await create("/inventory/parties", { kind: "SALE", name: "School Store Customer" }, accountant);
  await create("/accounting/ledgers/starter", {}, accountant);
  const ledgerSnapshot = async () => (await request(app).get("/accounting/ledgers").set("Authorization", accountant).expect(200)).body.data;
  const accounts = await ledgerSnapshot();
  const bank = accounts.find(row => row.name === "Bank");
  const capital = accounts.find(row => row.name === "Opening Balance Equity");
  const date = "2083/09/16";
  await create("/accounting/journals", { kind: "RECEIPT", fromLedgerId: capital.id, toLedgerId: bank.id,
    amount: "2400", postingDate: date, narration: "Initial funds", requestKey: randomUUID() }, accountant);
  const buy = (partyLedgerId: string) => create("/inventory/entries", { kind: "PURCHASE", partyLedgerId,
    postingDate: date, documentDate: date, externalRef: "HS-001", narration: "Paper purchase", requestKey: randomUUID(),
    lines: [{ itemId: item.id, quantity: "10", unitPrice: "100" }] }, accountant);
  const purchase = await buy(supplier.id);
  const otherPurchase = await buy(otherSupplier.id);
  const sale = await create("/inventory/entries", { kind: "SALE", partyLedgerId: customer.id,
    postingDate: date, documentDate: date, externalRef: "SHOP-001", narration: "Paper sale", requestKey: randomUUID(),
    lines: [{ itemId: item.id, quantity: "4", unitPrice: "150" }] }, accountant);
  const options = (partyLedgerId: string, kind: "PAYMENT" | "RECEIPT", token = accountant) => request(app)
    .get("/inventory/settlement-options").set("Authorization", token).query({ partyLedgerId, kind });
  expect((await options(supplier.id, "PAYMENT").expect(200)).body.data.documents).toEqual([
    expect.objectContaining({ id: purchase.id, externalRef: "HS-001", fiscalRef: purchase.journal.fiscalRef,
      total: "1000.00", outstanding: "1000.00", minimumPostingDate: date, isRefund: false }),
  ]);
  expect((await options(otherSupplier.id, "PAYMENT").expect(200)).body.data.documents[0].id).toBe(otherPurchase.id);
  expect((await options(customer.id, "RECEIPT").expect(200)).body.data.documents).toEqual([
    expect.objectContaining({ id: sale.id, externalRef: "SHOP-001", outstanding: "600.00" }),
  ]);
  expect((await options(customer.id, "PAYMENT").expect(200)).body.data.documents).toEqual([]);
  expect((await options(supplier.id, "RECEIPT").expect(200)).body.data.documents).toEqual([]);
  expect((await options(supplier.id, "PAYMENT", other).expect(200)).body.data.documents).toEqual([]);
  await options(supplier.id, "PAYMENT", teacher).expect(403);
  await options(supplier.id, "PAYMENT", admin).expect(403);
  await request(app).get("/inventory/settlement-options").query({ partyLedgerId: supplier.id, kind: "PAYMENT" }).expect(401);
  const submit = (doc: string, body: object, token = accountant) => request(app)
    .post("/inventory/documents/" + doc + "/settlements").set("Authorization", token).send(body);
  const payment = { partyLedgerId: supplier.id, ledgerId: bank.id, kind: "PAYMENT", amount: "400",
    postingDate: date, requestKey: randomUUID(), narration: "Partial cash settlement" };
  const beforeCount = await fixturePrisma.stockDocument.count({ where: { schoolId: school.school.id } });
  await submit(purchase.id, { ...payment, partyLedgerId: otherSupplier.id }).expect(400);
  await submit(otherPurchase.id, payment).expect(400);
  await submit(purchase.id, { ...payment, kind: "RECEIPT" }).expect(409);
  await submit(purchase.id, { ...payment, postingDate: "2083/09/15" }).expect(400);
  await submit(purchase.id, { ...payment, amount: "1001" }).expect(409);
  await submit(purchase.id, payment, admin).expect(403);
  await submit(purchase.id, payment, teacher).expect(403);
  await submit(purchase.id, payment, other).expect(400);
  const first = (await submit(purchase.id, payment).expect(200)).body.data;
  expect(first.journal).toMatchObject({ fiscalRef: first.fiscalRef, kind: "PAYMENT",
    narration: expect.stringContaining("HS-001"), lines: [
      { ledger: { id: supplier.id }, debit: "400", credit: "0" },
      { ledger: { id: bank.id }, debit: "0", credit: "400" },
    ] });
  expect((await submit(purchase.id, payment).expect(200)).body.data).toEqual(first);
  await submit(purchase.id, { ...payment, amount: "401" }).expect(409);
  expect((await options(supplier.id, "PAYMENT").expect(200)).body.data.documents[0].outstanding).toBe("600.00");
  const receipt = { partyLedgerId: customer.id, ledgerId: bank.id, kind: "RECEIPT", amount: "200",
    postingDate: date, requestKey: randomUUID(), narration: "" };
  const received = (await submit(sale.id, receipt).expect(200)).body.data;
  expect(received.journal).toMatchObject({ kind: "RECEIPT", lines: [
    { ledger: { id: bank.id }, debit: "200", credit: "0" },
    { ledger: { id: customer.id }, debit: "0", credit: "200" },
  ] });
  expect((await options(customer.id, "RECEIPT").expect(200)).body.data.documents[0].outstanding).toBe("400.00");
  const concurrent = await Promise.all([submit(purchase.id, { ...payment, amount: "600", requestKey: randomUUID() }),
    submit(purchase.id, { ...payment, amount: "600", requestKey: randomUUID() })]);
  expect(concurrent.map(row => row.status).sort()).toEqual([200, 409]);
  expect((await options(supplier.id, "PAYMENT").expect(200)).body.data.documents).toEqual([]);
  await submit(sale.id, { ...receipt, amount: "400", requestKey: randomUUID() }).expect(200);
  expect((await options(customer.id, "RECEIPT").expect(200)).body.data.documents).toEqual([]);
  expect(await fixturePrisma.stockDocument.count({ where: { schoolId: school.school.id } })).toBe(beforeCount);
  expect(await fixturePrisma.stockItem.findUnique({ where: { id: item.id } })).toMatchObject({
    quantity: expect.anything(), stockValue: expect.anything(),
  });
  const stock = (await request(app).get("/inventory/catalog").set("Authorization", accountant).expect(200)).body.data.items[0];
  expect(stock).toMatchObject({ quantity: "16", stockValue: "1600" });
  const final = Object.fromEntries((await ledgerSnapshot()).map(({ id, balance }) => [id, balance]));
  expect(final).toMatchObject({ [supplier.id]: "0.00", [otherSupplier.id]: "-1000.00", [customer.id]: "0.00", [bank.id]: "2000.00" });
  const statement = (await request(app).get("/accounting/financial-statements").set("Authorization", accountant)
    .query({ from: date, to: date }).expect(200)).body.data;
  expect(statement.trialBalance.difference).toBe("0.00");
  expect(statement.balanceSheet.difference).toBe("0.00");

  // A later credit note on a fully paid sale creates a refund (payment) reference.
  await create("/inventory/documents", { kind: "CREDIT_NOTE", originalId: sale.id, postingDate: date,
    narration: "Return one notebook", requestKey: randomUUID(), lines: [{ originalLineId: sale.lines[0].id, quantity: "1" }] }, accountant);
  expect((await options(customer.id, "PAYMENT").expect(200)).body.data.documents).toEqual([
    expect.objectContaining({ id: sale.id, outstanding: "150.00", isRefund: true }),
  ]);
  expect((await options(customer.id, "RECEIPT").expect(200)).body.data.documents).toEqual([]);
  await submit(sale.id, { ...receipt, kind: "PAYMENT", amount: "150", requestKey: randomUUID() }).expect(200);
  expect((await options(customer.id, "PAYMENT").expect(200)).body.data.documents).toEqual([]);
});
