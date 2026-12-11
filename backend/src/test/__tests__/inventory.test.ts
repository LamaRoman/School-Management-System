import { randomUUID } from "node:crypto";
import request from "supertest";
import { app, authHeader, cleanDatabase, createTestUser, disconnectDatabase, loginAs, seedSchoolContext } from "../helpers";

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
