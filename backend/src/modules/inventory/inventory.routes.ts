import { createHash } from "node:crypto";
import { InventoryLedgerRole, LedgerGroup, Prisma, StockDocumentKind } from "@prisma/client";
import { Router } from "express";
import { z } from "zod";
import { AppError } from "../../errors/errorHandler";
import { authenticate, authorize, getSchoolId } from "../auth/auth";
import { assertLiquidFunds, assertPostingDate, createJournal, lockBooks } from "../accounting/accounting.service";
import prisma from "../../utils/prisma";
import { todayInNepalBS } from "../fees/feeReceiptDate.service";

const router = Router();
router.use(authenticate, authorize("ADMIN", "ACCOUNTANT"));
const financeWrite = authorize("ACCOUNTANT");

const name = z.string().trim().min(1).max(100);
const invoiceParty = {
  PURCHASE: { group: LedgerGroup.SUNDRY_CREDITORS, legacyGroup: LedgerGroup.CURRENT_LIABILITIES, prefix: "SUP" },
  SALE: { group: LedgerGroup.SUNDRY_DEBTORS, legacyGroup: LedgerGroup.CURRENT_ASSETS, prefix: "CUS" },
} as const;

const id = z.string().min(1).max(64);
const quantity = z.string().regex(/^\d{1,9}(?:\.\d{1,3})?$/).transform(value => new Prisma.Decimal(value))
  .refine(value => value.greaterThan(0), "Quantity must be positive");
const price = z.string().regex(/^\d{1,11}(?:\.\d{1,2})?$/).transform(value => new Prisma.Decimal(value))
  .refine(value => value.greaterThan(0), "Unit price must be positive");
const vatRateInput = z.string().regex(/^\d{1,3}(?:\.\d{1,2})?$/).transform(value => new Prisma.Decimal(value))
  .refine(value => value.greaterThan(0) && value.lessThanOrEqualTo(100), "Enter a VAT rate between 0 and 100 percent.");
const vatAmountInput = z.string().regex(/^\d{1,14}(?:\.\d{1,2})?$/).transform(value => new Prisma.Decimal(value));
const stockUnit = z.string().trim().min(1).max(20).refine(unit => /\p{L}/u.test(unit), "Enter a unit such as piece, pair, or kg.");
const openingStockInput = z.object({
  quantity,
  unitCost: z.string().regex(/^\d{1,11}(?:\.\d{1,2})?$/).transform(value => new Prisma.Decimal(value)),
});

const header = z.object({
  postingDate: z.string().regex(/^\d{4}\/\d{2}\/\d{2}$/),
  narration: z.string().trim().min(1).max(500),
  externalRef: z.string().trim().max(100).optional(),
  partyPan: z.string().trim().regex(/^[0-9]{9}$/, "Enter a nine-digit PAN.").optional(),
  evidence: z.string().max(2800000).optional(),
  documentDate: z.string().regex(/^\d{4}\/\d{2}\/\d{2}$/).optional(),
  settlement: z.object({ ledgerId: id, amount: price }).optional(),
  missingRefReason: z.string().trim().min(1).max(250).optional(),
  requestKey: z.string().uuid(),
});
const invoiceSchema = header.extend({
  kind: z.enum(["PURCHASE", "SALE"]),
  partyLedgerId: id,
  lines: z.array(z.object({
    itemId: id, quantity, unitPrice: price, discount: vatAmountInput.optional(), unit: stockUnit.optional(), vatRate: vatRateInput.optional(), vatAmount: vatAmountInput.optional(),
  })).min(1).max(50),
}).refine(input => input.lines.every(line => line.vatAmount === undefined
  || (input.kind === "PURCHASE" && line.vatRate === undefined)), {
  message: "Enter one VAT value per line. Purchases accept a rate or an amount, and sales accept a rate.",
}).refine(input => input.kind === "PURCHASE" || input.lines.every(line => line.unit === undefined), {
  message: "Set the unit of measure through a purchase entry.",
});
const returnSchema = header.extend({
  kind: z.enum(["DEBIT_NOTE", "CREDIT_NOTE"]),
  originalId: id,
  lines: z.array(z.object({ originalLineId: id, quantity })).min(1).max(50),
});
const postingSchema = z.union([invoiceSchema, returnSchema]);
type InvoiceInput = z.infer<typeof invoiceSchema>;
type ReturnInput = z.infer<typeof returnSchema>;

function isReturn(input: InvoiceInput | ReturnInput): input is ReturnInput {
  return input.kind === "DEBIT_NOTE" || input.kind === "CREDIT_NOTE";
}

const zero = new Prisma.Decimal(0);
const maxValue = new Prisma.Decimal("99999999999999.99");
const maxQuantity = new Prisma.Decimal("9999999999999.999");
const rounded = (amount: Prisma.Decimal) => amount.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);

const paymentSelect = {
  number: true, fiscalRef: true, kind: true, postingDate: true,
  lines: { where: { debit: { gt: 0 } }, select: { debit: true } },
} satisfies Prisma.AccountingJournalSelect;

const documentSelect = {
  id: true, kind: true, total: true, vatAmount: true, externalRef: true, partyPan: true, evidenceType: true, documentDate: true, missingRefReason: true, partyName: true,
  settlement: { select: paymentSelect },
  subsequentPayments: { select: paymentSelect, orderBy: { number: "asc" } },
  returns: { select: { total: true, journal: { select: { postingDate: true } }, settlement: { select: paymentSelect } } },
  journal: { select: { number: true, fiscalRef: true, postingDate: true, narration: true } },
  partyLedger: { select: { id: true, code: true, name: true } },
  original: { select: { id: true, kind: true, journal: { select: { number: true, fiscalRef: true } } } },
  lines: {
    orderBy: { position: "asc" },
    select: {
      id: true, originalLineId: true, quantity: true, unitPrice: true, discount: true, amount: true, cost: true, vatRate: true, vatAmount: true, itemName: true,
      item: { select: { id: true, code: true, name: true, unit: true } },
      returns: { select: { quantity: true } },
    },
  },
} satisfies Prisma.StockDocumentSelect;

function invoiceDisplay({ partyName, partyLedger, lines, ...document }: Prisma.StockDocumentGetPayload<{ select: typeof documentSelect }>) {
  const returned = document.returns.reduce((sum, row) => sum.plus(row.total).minus(row.settlement?.lines[0]?.debit ?? 0), zero);
  const linkedBalance = document.subsequentPayments.reduce((balance, payment) => {
    const reduces = payment.kind === (document.kind === "PURCHASE" ? "PAYMENT" : "RECEIPT");
    return balance.plus(payment.lines[0].debit.mul(reduces ? -1 : 1));
  }, document.total.minus(returned).minus(document.settlement?.lines[0]?.debit ?? 0));
  return {
    ...document, linkedBalance: linkedBalance.toFixed(2),
    partyLedger: { ...partyLedger, name: partyName ?? partyLedger.name },
    lines: lines.map(({ itemName, item, ...line }) => ({ ...line, item: { ...item, name: itemName ?? item.name } })),
  };
}

const itemSelect = {
  id: true, code: true, name: true, unit: true, quantity: true, stockValue: true, openingDate: true,
  lines: { take: 1, select: { id: true } },
  group: { select: { id: true, name: true } },
  category: { select: { id: true, name: true, group: { select: { id: true, name: true } } } },
} satisfies Prisma.StockItemSelect;

type CatalogItem = Prisma.StockItemGetPayload<{ select: typeof itemSelect }>;

function catalogItem({ lines, ...item }: CatalogItem) {
  return { ...item, group: item.category?.group ?? item.group, canSetOpening: !lines.length && !item.openingDate && item.quantity.isZero() && item.stockValue.isZero() };
}

const itemClassification = z.object({ groupId: id.nullish(), categoryId: id.nullish() });

async function resolveItemClassification(tx: Prisma.TransactionClient, schoolId: string, input: z.infer<typeof itemClassification>) {
  if (input.categoryId) {
    const category = await tx.stockCategory.findUnique({
      where: { schoolId_id: { schoolId, id: input.categoryId } }, select: { id: true, groupId: true },
    });
    if (!category) throw new AppError("Choose a stock category from this school.");
    if (input.groupId && input.groupId !== category.groupId) throw new AppError("Choose a category from the selected stock group.");
    return { categoryId: category.id, groupId: null };
  }
  if (input.groupId) {
    const group = await tx.stockGroup.findUnique({
      where: { schoolId_id: { schoolId, id: input.groupId } }, select: { id: true },
    });
    if (!group) throw new AppError("Choose a stock group from this school.");
    return { categoryId: null, groupId: group.id };
  }
  return { categoryId: null, groupId: null };
}

router.get("/catalog", async (req, res) => {
  const schoolId = getSchoolId(req);
  const [groups, items] = await Promise.all([
    prisma.stockGroup.findMany({
      where: { schoolId }, orderBy: { name: "asc" },
      select: { id: true, name: true, categories: { orderBy: { name: "asc" }, select: { id: true, name: true } } },
    }),
    prisma.stockItem.findMany({ where: { schoolId }, orderBy: { code: "asc" }, select: itemSelect }),
  ]);
  res.json({ data: { groups, items: items.map(catalogItem) } });
});

router.post("/groups", financeWrite, async (req, res) => {
  const input = z.object({ name }).parse(req.body);
  const group = await prisma.stockGroup.create({ data: { schoolId: getSchoolId(req), name: input.name } });
  res.status(201).json({ data: { id: group.id, name: group.name } });
});

router.post("/categories", financeWrite, async (req, res) => {
  const { groupId, name: categoryName } = z.object({ groupId: id, name }).parse(req.body);
  const schoolId = getSchoolId(req);
  const group = await prisma.stockGroup.findFirst({ where: { schoolId, id: groupId }, select: { id: true } });
  if (!group) throw new AppError("Choose a stock group from this school.");
  const category = await prisma.stockCategory.create({ data: { schoolId, groupId, name: categoryName } });
  res.status(201).json({ data: { id: category.id, name: category.name, groupId } });
});

router.post("/items", financeWrite, async (req, res) => {
  const { name: itemName, code, unit, ...classification } = itemClassification.extend({
    name, code: z.string().trim().toUpperCase().regex(/^[A-Z0-9][A-Z0-9-]{0,19}$/),
    unit: stockUnit.optional(), opening: z.never({ invalid_type_error: "Record opening stock from the item row after creating it." }).optional(),
  }).parse(req.body);
  const schoolId = getSchoolId(req);
  const item = await prisma.$transaction(async tx => {
    await lockBooks(tx, schoolId);
    const grouping = await resolveItemClassification(tx, schoolId, classification);
    return tx.stockItem.create({ data: { schoolId, ...grouping, name: itemName, code, unit }, select: itemSelect });
  });
  res.status(201).json({ data: catalogItem(item) });
});

router.patch(["/items/:id", "/items/:id/classification"], financeWrite, async (req, res) => {
  const input = itemClassification.extend({ name: name.optional() })
    .refine(value => value.name !== undefined || value.groupId !== undefined || value.categoryId !== undefined, {
      message: "Enter the item name or choose its group and category.",
    }).parse(req.body);
  const schoolId = getSchoolId(req);
  const item = await prisma.$transaction(async tx => {
    await lockBooks(tx, schoolId);
    const key = { schoolId_id: { schoolId, id: req.params.id } };
    const existing = await tx.stockItem.findUnique({ where: key, select: { id: true, name: true } });
    if (!existing) throw new AppError("Stock item not found", 404);
    const grouping = input.groupId !== undefined || input.categoryId !== undefined
      ? await resolveItemClassification(tx, schoolId, input)
      : {};
    if (input.name !== undefined && input.name !== existing.name) {
      await tx.stockDocumentLine.updateMany({
        where: { schoolId, itemId: existing.id, itemName: null }, data: { itemName: existing.name },
      });
      await tx.auditLog.create({
        data: {
          userId: req.user!.userId, action: "STOCK_ITEM_RENAMED", entity: "StockItem", entityId: existing.id,
          detail: { before: existing.name, after: input.name }, ipAddress: req.ip ?? null,
        },
      });
    }
    return tx.stockItem.update({ where: key, data: { ...grouping, name: input.name }, select: itemSelect });
  });
  res.json({ data: catalogItem(item) });
});

router.post("/items/:id/opening-stock", financeWrite, async (req, res) => {
  const { unit, ...opening } = openingStockInput.extend({ unit: stockUnit }).parse(req.body);
  const schoolId = getSchoolId(req);
  const item = await prisma.$transaction(async tx => {
    await lockBooks(tx, schoolId);
    const existing = await tx.stockItem.findUnique({
      where: { schoolId_id: { schoolId, id: req.params.id } }, select: itemSelect,
    });
    if (!existing) throw new AppError("Stock item not found", 404);
    return recordOpeningStock(tx, schoolId, existing, unit, opening, req.user!.userId);
  });
  res.status(201).json({ data: catalogItem(item) });
});

router.post("/parties", financeWrite, async (req, res) => {
  const { kind, name: partyName } = z.object({ kind: z.enum(["PURCHASE", "SALE"]), name }).parse(req.body);
  const schoolId = getSchoolId(req);
  const { group, legacyGroup, prefix } = invoiceParty[kind];
  const party = await prisma.$transaction(async tx => {
    await lockBooks(tx, schoolId);
    const existing = await tx.accountingLedger.findFirst({
      where: {
        schoolId, group: { in: [group, legacyGroup] }, feeRole: null, inventoryRole: null,
        name: { equals: partyName, mode: "insensitive" },
      },
      select: { id: true },
    });
    if (existing) throw new AppError("A ledger with this name already exists. Select it on the entry.", 409);
    const codes = await tx.accountingLedger.findMany({
      where: { schoolId, code: { startsWith: `${prefix}-` } }, select: { code: true },
    });
    const used = new Set(codes.map(ledger => ledger.code));
    let next = 1;
    let code = `${prefix}-001`;
    while (used.has(code)) code = `${prefix}-${String(++next).padStart(3, "0")}`;
    return tx.accountingLedger.create({
      data: { schoolId, code, name: partyName, group },
      select: { id: true, code: true, name: true, group: true },
    });
  });
  res.status(201).json({ data: party });
});

router.get("/documents/:id/evidence", async (req, res) => {
  const record = await prisma.stockDocument.findFirst({
    where: { schoolId: getSchoolId(req), id: req.params.id },
    select: { evidence: true, evidenceType: true },
  });
  if (!record?.evidence || !record.evidenceType) throw new AppError("Document attachment unavailable.", 404);
  res.set("Cache-Control", "private, no-store").attachment("supporting-document." + record.evidenceType)
    .type("application/octet-stream").send(record.evidence);
});

function decodeEvidence(value?: string) {
  if (!value) return {};
  const match = /^data:(application\/pdf|image\/png|image\/jpeg);base64,/.exec(value);
  if (!match) throw new AppError("Choose a PDF, PNG or JPEG.");
  const data = value.slice(match[0].length);
  const evidence = Buffer.from(data, "base64");
  const [evidenceType, magic] = match[1] === "application/pdf" ? ["pdf", "255044462d"]
    : match[1] === "image/png" ? ["png", "89504e470d0a1a0a"] : ["jpg", "ffd8ff"];
  if (evidence.length > 2097152 || evidence.toString("base64") !== data ||
    !evidence.subarray(0, magic.length / 2).equals(Buffer.from(magic, "hex"))) {
    throw new AppError("Choose a valid PDF, PNG or JPEG up to 2 MB.");
  }
  return { evidence, evidenceType };
}

router.get("/documents", async (req, res) => {
  const filters = z.object({
    before: z.coerce.number().int().positive().max(2_147_483_647).optional(),
    kind: z.nativeEnum(StockDocumentKind).optional(),
    externalRef: z.string().trim().min(1).max(100).optional(),
    fiscalRef: z.string().trim().max(50).optional(),
    invoice: z.coerce.number().int().positive().max(2_147_483_647).optional(),
  }).parse(req.query);
  const docs = await prisma.stockDocument.findMany({
    where: {
      schoolId: getSchoolId(req), kind: filters.kind, externalRef: filters.externalRef,
      journal: { fiscalRef: filters.fiscalRef, number: filters.invoice ?? (filters.before ? { lt: filters.before } : undefined) },
    },
    orderBy: { journal: { number: "desc" } },
    take: 31, select: documentSelect,
  });
  res.json({ data: { documents: docs.slice(0, 30).map(invoiceDisplay), nextBefore: docs.length > 30 ? docs[29].journal.number : null } });
});

const systemLedgers = [
  { role: InventoryLedgerRole.STOCK, code: "INV-STOCK", name: "Stock-in-Hand", group: LedgerGroup.CURRENT_ASSETS },
  { role: InventoryLedgerRole.SALES, code: "INV-SALES", name: "Stock Sales", group: LedgerGroup.DIRECT_INCOME },
  { role: InventoryLedgerRole.COST_OF_SALES, code: "INV-COGS", name: "Cost of Goods Sold", group: LedgerGroup.DIRECT_EXPENSES },
  { role: InventoryLedgerRole.PURCHASE_RETURN_VARIANCE, code: "INV-VARIANCE", name: "Purchase Return Variance", group: LedgerGroup.DIRECT_EXPENSES },
];

const vatLedgers = {
  INPUT_VAT: { role: InventoryLedgerRole.INPUT_VAT, code: "VAT-INPUT", name: "Input VAT", group: LedgerGroup.DUTIES_AND_TAXES },
  OUTPUT_VAT: { role: InventoryLedgerRole.OUTPUT_VAT, code: "VAT-OUTPUT", name: "Output VAT", group: LedgerGroup.DUTIES_AND_TAXES },
};

async function ensureSystemLedgers(tx: Prisma.TransactionClient, schoolId: string, vatRole?: keyof typeof vatLedgers) {
  const existing = await tx.accountingLedger.findMany({ where: { schoolId }, select: { id: true, code: true, inventoryRole: true } });
  const byRole = new Map(existing.map(ledger => [ledger.inventoryRole, ledger.id]));
  const occupied = new Set(existing.map(ledger => ledger.code));
  const required = vatRole ? [...systemLedgers, vatLedgers[vatRole]] : systemLedgers;
  for (const { role, code, name, group } of required) {
    if (byRole.has(role)) continue;
    let available = code;
    for (let suffix = 2; occupied.has(available); suffix++) available = `${code}-${suffix}`;
    const ledger = await tx.accountingLedger.create({ data: { schoolId, code: available, name, group, inventoryRole: role } });
    byRole.set(role, ledger.id);
    occupied.add(available);
  }
  return byRole;
}

// The caller holds the books lock so an opening and an invoice cannot post concurrently.
async function recordOpeningStock(
  tx: Prisma.TransactionClient, schoolId: string, item: CatalogItem, unit: string,
  { quantity, unitCost }: z.infer<typeof openingStockInput>, createdById: string,
) {
  if (!catalogItem(item).canSetOpening) throw new AppError("Opening stock can only be recorded before the item’s first stock movement.", 409);
  const stockValue = rounded(quantity.mul(unitCost));
  if (stockValue.greaterThan(maxValue) || (unitCost.greaterThan(0) && stockValue.isZero())) {
    throw new AppError("Enter a quantity and unit cost with a supported total stock value.");
  }
  const postingDate = todayInNepalBS();
  let voucherNumber: number | undefined;
  if (stockValue.greaterThan(0)) {
    const ledgers = await ensureSystemLedgers(tx, schoolId);
    const equityName = "Opening Balance Equity";
    let equity = await tx.accountingLedger.findFirst({
      where: { schoolId, name: equityName, group: LedgerGroup.CAPITAL_ACCOUNT },
      orderBy: { code: "asc" }, select: { id: true },
    });
    if (!equity) {
      const occupied = new Set((await tx.accountingLedger.findMany({
        where: { schoolId, code: { startsWith: "3000" } }, select: { code: true },
      })).map(ledger => ledger.code));
      let code = "3000";
      for (let suffix = 2; occupied.has(code); suffix++) code = `3000-${suffix}`;
      equity = await tx.accountingLedger.create({
        data: { schoolId, code, name: equityName, group: LedgerGroup.CAPITAL_ACCOUNT }, select: { id: true },
      });
    }
    const journal = await createJournal(tx, {
      schoolId, kind: "JOURNAL", postingDate, createdById,
      requestKey: `stock-opening:${item.id}`, requestHash: createHash("sha256").update(item.id).digest("hex"),
      narration: `Opening stock · ${item.code} · ${item.name}`,
      lines: [
        { ledgerId: ledgers.get(InventoryLedgerRole.STOCK)!, debit: stockValue, credit: zero },
        { ledgerId: equity.id, debit: zero, credit: stockValue },
      ],
    });
    voucherNumber = journal.number;
  }
  await tx.auditLog.create({
    data: {
      userId: createdById, action: "STOCK_OPENING_RECORDED", entity: "StockItem", entityId: item.id,
      detail: { postingDate, unit, quantity: quantity.toString(), unitCost: unitCost.toFixed(2), stockValue: stockValue.toFixed(2), voucherNumber },
    },
  });
  return tx.stockItem.update({
    where: { id: item.id }, data: { quantity, stockValue, unit, openingDate: postingDate }, select: itemSelect,
  });
}

type Stock = { id: string; name: string; quantity: Prisma.Decimal; stockValue: Prisma.Decimal };
type DocumentLine = {
  stock: Stock;
  itemName: string;
  unit?: string;
  quantity: Prisma.Decimal;
  unitPrice: Prisma.Decimal;
  amount: Prisma.Decimal;
  discount?: Prisma.Decimal;
  cost: Prisma.Decimal;
  vatRate?: Prisma.Decimal | null;
  vatAmount: Prisma.Decimal;
  originalLineId?: string;
};

function outgoingCost(stock: Stock, quantity: Prisma.Decimal) {
  if (stock.quantity.lessThan(quantity)) throw new AppError(`Insufficient stock for ${stock.name}.`, 409);
  return quantity.equals(stock.quantity) ? stock.stockValue : rounded(stock.stockValue.mul(quantity).div(stock.quantity));
}

async function invoiceLines(tx: Prisma.TransactionClient, schoolId: string, input: InvoiceInput) {
  const ids = input.lines.map(line => line.itemId);
  if (new Set(ids).size !== ids.length) throw new AppError("Add each stock item only once per entry.");
  const stocks = await tx.stockItem.findMany({ where: { schoolId, id: { in: ids } } });
  if (stocks.length !== ids.length) throw new AppError("Choose stock items from this school.");
  const byId = new Map(stocks.map(stock => [stock.id, stock]));
  return input.lines.map(({ itemId, quantity, unitPrice, discount, unit, vatRate, vatAmount }): DocumentLine => {
    const stock = byId.get(itemId)!;
    if (stock.openingDate && input.postingDate < stock.openingDate) {
      throw new AppError(`The posting date cannot be before opening stock for ${stock.name}.`, 409);
    }
    if (stock.unit && unit && stock.unit.toLowerCase() !== unit.toLowerCase()) {
      throw new AppError(`Use the existing unit (${stock.unit}) for ${stock.name}.`, 409);
    }
    const amount = rounded(quantity.mul(unitPrice)).minus(discount ?? zero);
    if (amount.lte(0) || amount.greaterThan(maxValue)) throw new AppError("Each transaction line must have a supported positive value.");
    const tax = vatAmount ?? (vatRate ? rounded(amount.mul(vatRate).div(100)) : zero);
    if (tax.greaterThan(amount)) throw new AppError("VAT cannot exceed the line amount.");
    return { stock, itemName: stock.name, unit: stock.unit ? undefined : unit, quantity, unitPrice, discount, amount, vatRate, vatAmount: tax, cost: input.kind === "PURCHASE" ? amount : outgoingCost(stock, quantity) };
  });
}

async function returnLines(tx: Prisma.TransactionClient, schoolId: string, input: ReturnInput) {
  const original = await tx.stockDocument.findFirst({
    where: { schoolId, id: input.originalId, kind: input.kind === "DEBIT_NOTE" ? "PURCHASE" : "SALE" },
    select: { id: true, partyLedgerId: true, partyName: true, journal: { select: { postingDate: true } }, partyLedger: { select: { name: true } }, lines: { include: { item: true, returns: { select: { quantity: true } } } } },
  });
  if (!original) throw new AppError("Choose an original transaction of the matching type.", 404);
  if (input.postingDate < original.journal.postingDate) throw new AppError("A return cannot be dated before its original transaction.");
  const ids = input.lines.map(line => line.originalLineId);
  if (new Set(ids).size !== ids.length) throw new AppError("Add each original transaction line only once.");
  const originalById = new Map(original.lines.map(line => [line.id, line]));
  const lines = input.lines.map(({ originalLineId, quantity }): DocumentLine => {
    const line = originalById.get(originalLineId);
    if (!line) throw new AppError("Every returned item must belong to the selected transaction.");
    const alreadyReturned = line.returns.reduce((sum, row) => sum.plus(row.quantity), zero);
    const cumulative = alreadyReturned.plus(quantity);
    if (cumulative.greaterThan(line.quantity)) throw new AppError(`Return quantity exceeds the unreturned quantity for ${line.item.name}.`, 409);
    const proration = (value: Prisma.Decimal) => rounded(value.mul(cumulative).div(line.quantity))
      .minus(rounded(value.mul(alreadyReturned).div(line.quantity)));
    return {
      stock: line.item, itemName: line.itemName ?? line.item.name, quantity, unitPrice: line.unitPrice, discount: line.discount ? proration(line.discount) : undefined, amount: proration(line.amount), originalLineId,
      vatRate: line.vatRate, vatAmount: proration(line.vatAmount),
      cost: input.kind === "DEBIT_NOTE" ? outgoingCost(line.item, quantity) : proration(line.cost),
    };
  });
  return { original, lines };
}

router.post(["/documents", "/documents/with-vat", "/entries"], financeWrite, async (req, res) => {
  const input = postingSchema.parse(req.body);
  const evidence = decodeEvidence(input.evidence);
  const schoolId = getSchoolId(req);
  assertPostingDate(input.postingDate);
  // Older clients omit these fields. The new entry form always requires evidence.
  if (req.path === "/entries") {
    if (!input.externalRef && !input.missingRefReason) throw new AppError("Enter the document number or explain why it is unavailable.");
    if (input.externalRef && !input.documentDate) throw new AppError("Enter the original document date.");
  }
  if (input.documentDate) {
    assertPostingDate(input.documentDate);
    if (input.documentDate > input.postingDate) throw new AppError("Document date cannot follow the posting date.");
  }
  if (input.externalRef && input.missingRefReason) throw new AppError("Choose a reference or a reason, not both.");
  const { requestKey, ...payload } = input;
  const requestHash = createHash("sha256").update(JSON.stringify(payload)).digest("hex");
  const result = await prisma.$transaction(async tx => {
    // Shares the lock used by payment/receipt vouchers and prevents overselling and over-returning.
    await lockBooks(tx, schoolId);
    const prior = await tx.accountingJournal.findUnique({
      where: { schoolId_requestKey: { schoolId, requestKey } },
      select: { requestHash: true, stockDocuments: { select: documentSelect, take: 1 } },
    });
    if (prior) {
      if (prior.requestHash !== requestHash || !prior.stockDocuments.length) {
        throw new AppError("This request was already used for another voucher.", 409);
      }
      return { document: prior.stockDocuments[0], created: false };
    }

    let partyLedgerId: string;
    let partyName: string;
    let originalId: string | undefined;
    let lines: DocumentLine[];
    if (isReturn(input)) {
      const returned = await returnLines(tx, schoolId, input);
      partyLedgerId = returned.original.partyLedgerId;
      partyName = returned.original.partyName ?? returned.original.partyLedger.name;
      originalId = returned.original.id;
      lines = returned.lines;
    } else {
      const party = await tx.accountingLedger.findFirst({
        where: {
          id: input.partyLedgerId, schoolId, inventoryRole: null, feeRole: null,
          group: { in: [invoiceParty[input.kind].group, invoiceParty[input.kind].legacyGroup] },
        },
      });
      if (!party) throw new AppError(input.kind === "PURCHASE" ? "Choose a supplier payable ledger." : "Choose a customer receivable ledger.");
      partyLedgerId = party.id;
      partyName = party.name;
      lines = await invoiceLines(tx, schoolId, input);
    }
    // The school books lock serializes concurrent submissions, including retries.
    if (input.externalRef) {
      const date = input.documentDate ?? input.postingDate;
      const year = Number(date.slice(0, 4)) - (Number(date.slice(5, 7)) < 4 ? 1 : 0);
      const period = { gte: `${year}/04/01`, lt: `${year + 1}/04/01` };
      const duplicate = await tx.stockDocument.findFirst({
        where: {
          schoolId, partyLedgerId, kind: input.kind, externalRef: { equals: input.externalRef, mode: "insensitive" },
          OR: [{ documentDate: period }, { documentDate: null, journal: { postingDate: period } }],
        }, select: { id: true },
      });
      if (duplicate) throw new AppError("This party already has that document number for this transaction type and fiscal year.", 409);
    }
    const subtotal = lines.reduce((sum, line) => sum.plus(line.amount), zero);
    const vatAmount = lines.reduce((sum, line) => sum.plus(line.vatAmount), zero);
    const total = subtotal.plus(vatAmount);
    const cost = lines.reduce((sum, line) => sum.plus(line.cost), zero);
    if (total.greaterThan(maxValue) || cost.greaterThan(maxValue)) throw new AppError("Document value exceeds the supported amount.");
    if (total.equals(0) && cost.equals(0)) throw new AppError("Choose quantities that produce a nonzero return value.");

    const purchaseSide = input.kind === "PURCHASE" || input.kind === "DEBIT_NOTE";
    const vatRole = vatAmount.isZero() ? undefined : purchaseSide ? "INPUT_VAT" : "OUTPUT_VAT";
    const system = await ensureSystemLedgers(tx, schoolId, vatRole);
    const stockLedger = system.get(InventoryLedgerRole.STOCK)!;
    const salesLedger = system.get(InventoryLedgerRole.SALES)!;
    const costLedger = system.get(InventoryLedgerRole.COST_OF_SALES)!;
    const varianceLedger = system.get(InventoryLedgerRole.PURCHASE_RETURN_VARIANCE)!;
    const postLine = (ledgerId: string, signedDebit: Prisma.Decimal) => ({
      ledgerId, debit: signedDebit.greaterThan(0) ? signedDebit : zero,
      credit: signedDebit.lessThan(0) ? signedDebit.negated() : zero,
    });
    const journalByKind = {
      PURCHASE: () => [postLine(stockLedger, subtotal), postLine(partyLedgerId, total.negated())],
      SALE: () => [postLine(partyLedgerId, total), postLine(salesLedger, subtotal.negated()), postLine(costLedger, cost), postLine(stockLedger, cost.negated())],
      DEBIT_NOTE: () => [postLine(partyLedgerId, total), postLine(stockLedger, cost.negated()), postLine(varianceLedger, cost.minus(subtotal))],
      CREDIT_NOTE: () => [postLine(salesLedger, subtotal), postLine(partyLedgerId, total.negated()), postLine(stockLedger, cost), postLine(costLedger, cost.negated())],
    };
    const journalLines = journalByKind[input.kind]();
    if (vatRole) {
      const taxDebit = input.kind === "PURCHASE" || input.kind === "CREDIT_NOTE" ? vatAmount : vatAmount.negated();
      journalLines.push(postLine(system.get(vatRole)!, taxDebit));
    }
    const journal = await createJournal(tx, {
      schoolId, kind: input.kind, postingDate: input.postingDate, narration: input.narration,
      createdById: req.user!.userId, requestKey, requestHash,
      lines: journalLines.filter(line => !line.debit.equals(0) || !line.credit.equals(0)),
    });
    let settlementId: string | undefined;
    if (input.settlement) {
      const { amount, ledgerId } = input.settlement;
      if (amount.gt(total)) throw new AppError("Payment cannot exceed this entry total.");
      const liquid = await tx.accountingLedger.findFirst({
        where: { schoolId, id: ledgerId, group: { in: ["CASH_IN_HAND", "BANK_ACCOUNTS"] }, inventoryRole: null },
        select: { id: true, name: true },
      });
      if (!liquid) throw new AppError("Select a cash or bank ledger belonging to this school.");
      const outgoing = input.kind === "PURCHASE" || input.kind === "CREDIT_NOTE";
      if (outgoing) await assertLiquidFunds(tx, schoolId, liquid, input.postingDate, amount);
      const settlement = await createJournal(tx, {
        schoolId, kind: outgoing ? "PAYMENT" : "RECEIPT", postingDate: input.postingDate,
        narration: `Settlement of voucher #${journal.number} · ${partyName}`,
        createdById: req.user!.userId, requestKey: `stock-settlement:${requestKey}`, requestHash,
        lines: [
          postLine(outgoing ? partyLedgerId : ledgerId, amount),
          postLine(outgoing ? ledgerId : partyLedgerId, amount.negated()),
        ],
      });
      settlementId = settlement.id;
    }
    const document = await tx.stockDocument.create({
      data: { schoolId, journalId: journal.id, settlementId, ...evidence, partyPan: input.partyPan, kind: input.kind, partyLedgerId, partyName, originalId, externalRef: input.externalRef || null, documentDate: input.documentDate, missingRefReason: input.missingRefReason, total, vatAmount },
    });

    const incoming = input.kind === "PURCHASE" || input.kind === "CREDIT_NOTE";
    for (const { stock, unit, quantity, cost } of lines) {
      const balance = incoming ? stock.quantity.plus(quantity) : stock.quantity.minus(quantity);
      const value = incoming ? stock.stockValue.plus(cost) : stock.stockValue.minus(cost);
      if (balance.greaterThan(maxQuantity) || value.greaterThan(maxValue)) throw new AppError(`Stock balance exceeds the supported limit for ${stock.name}.`);
      await tx.stockItem.update({ where: { id: stock.id }, data: { quantity: balance, stockValue: value, ...(unit ? { unit } : {}) } });
    }
    await tx.stockDocumentLine.createMany({
      data: lines.map(({ stock, itemName, quantity, unitPrice, discount, amount, cost, vatRate, vatAmount, originalLineId }, position) => ({
        schoolId, documentId: document.id, itemId: stock.id, itemName, quantity, unitPrice, discount, amount, cost, vatRate, vatAmount, originalLineId, position,
      })),
    });
    return {
      document: await tx.stockDocument.findUniqueOrThrow({ where: { id: document.id }, select: documentSelect }),
      created: true,
    };
  }, { timeout: 15000 });
  res.status(result.created ? 201 : 200).json({ data: invoiceDisplay(result.document) });
});

router.post("/documents/:id/settlements", financeWrite, async (req, res) => {
  const schoolId = getSchoolId(req);
  const { ledgerId, amount, postingDate, requestKey, kind } = z.object({
    ledgerId: id, amount: price, postingDate: z.string(), requestKey: z.string().uuid(),
    kind: z.enum(["PAYMENT", "RECEIPT"]),
  }).parse(req.body);
  assertPostingDate(postingDate);
  const requestHash = createHash("sha256").update(JSON.stringify([req.params.id, ledgerId, amount, postingDate, kind])).digest("hex");
  const journal = await prisma.$transaction(async tx => {
    await lockBooks(tx, schoolId);
    const prior = await tx.accountingJournal.findUnique({
      where: { schoolId_requestKey: { schoolId, requestKey } }, select: { ...paymentSelect, requestHash: true },
    });
    if (prior) {
      if (prior.requestHash !== requestHash) throw new AppError("Voucher request already used.", 409);
      return prior;
    }
    const row = await tx.stockDocument.findFirst({
      where: { id: req.params.id, schoolId, originalId: null }, select: documentSelect,
    });
    if (!row?.journal.fiscalRef) throw new AppError("Use the party ledger for historical transactions.");
    const balance = new Prisma.Decimal(invoiceDisplay(row).linkedBalance);
    const outgoing = (row.kind === "PURCHASE") === balance.gt(0);
    if (amount.gt(balance.abs()) || outgoing !== (kind === "PAYMENT"))
      throw new AppError("Check the remaining amount and payment direction.", 409);
    const dates = [row.journal, ...row.subsequentPayments, ...row.returns.map(r => r.journal)];
    if (dates.some(d => d.postingDate > postingDate)) throw new AppError("Choose a date on or after the last linked transaction.");
    const account = await tx.accountingLedger.findFirst({
      where: { schoolId, id: ledgerId, group: { in: ["CASH_IN_HAND", "BANK_ACCOUNTS"] }, inventoryRole: null },
    });
    if (!account) throw new AppError("Choose a cash or bank account.");
    if (outgoing) await assertLiquidFunds(tx, schoolId, account, postingDate, amount);
    const party = row.partyLedger.id;
    return createJournal(tx, {
      schoolId, kind, postingDate, requestKey, requestHash, createdById: req.user!.userId,
      settledDocumentId: row.id, narration: "Settlement of " + row.journal.fiscalRef,
      lines: [
        { ledgerId: outgoing ? party : account.id, debit: amount, credit: zero },
        { ledgerId: outgoing ? account.id : party, debit: zero, credit: amount },
      ],
    });
  });
  res.json({ data: { fiscalRef: journal.fiscalRef } });
});

export default router;
