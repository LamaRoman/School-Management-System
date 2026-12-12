import { createHash } from "node:crypto";
import { InventoryLedgerRole, LedgerGroup, Prisma, StockDocumentKind } from "@prisma/client";
import { Router } from "express";
import { z } from "zod";
import { AppError } from "../middleware/errorHandler";
import { authenticate, authorize, getSchoolId } from "../middleware/auth";
import { assertPostingDate, createJournal, lockBooks } from "../services/accounting.service";
import prisma from "../utils/prisma";

const router = Router();
router.use(authenticate, authorize("ADMIN", "ACCOUNTANT"));
const financeWrite = authorize("ACCOUNTANT");

const name = z.string().trim().min(1).max(100);
const id = z.string().min(1).max(64);
const quantity = z.string().regex(/^\d{1,9}(?:\.\d{1,3})?$/).transform(value => new Prisma.Decimal(value))
  .refine(value => value.greaterThan(0), "Quantity must be positive");
const price = z.string().regex(/^\d{1,11}(?:\.\d{1,2})?$/).transform(value => new Prisma.Decimal(value))
  .refine(value => value.greaterThan(0), "Unit price must be positive");
const vatRateInput = z.string().regex(/^\d{1,3}(?:\.\d{1,2})?$/).transform(value => new Prisma.Decimal(value))
  .refine(value => value.greaterThan(0) && value.lessThanOrEqualTo(100), "Enter a VAT rate between 0 and 100 percent.");
const vatAmountInput = z.string().regex(/^\d{1,14}(?:\.\d{1,2})?$/).transform(value => new Prisma.Decimal(value));
const header = z.object({
  postingDate: z.string().regex(/^\d{4}\/\d{2}\/\d{2}$/),
  narration: z.string().trim().min(1).max(500),
  externalRef: z.string().trim().max(100).optional(),
  requestKey: z.string().uuid(),
});
const invoiceSchema = header.extend({
  kind: z.enum(["PURCHASE", "SALE"]),
  partyLedgerId: id,
  lines: z.array(z.object({
    itemId: id, quantity, unitPrice: price, vatRate: vatRateInput.optional(), vatAmount: vatAmountInput.optional(),
  })).min(1).max(50),
}).refine(input => input.lines.every(line => input.kind === "PURCHASE" ? line.vatRate === undefined : line.vatAmount === undefined), {
  message: "Enter the VAT amount from a purchase invoice or a VAT rate on a sale.",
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

const documentSelect = {
  id: true, kind: true, total: true, vatAmount: true, externalRef: true,
  journal: { select: { number: true, postingDate: true, narration: true } },
  partyLedger: { select: { id: true, code: true, name: true } },
  original: { select: { id: true, kind: true, journal: { select: { number: true } } } },
  lines: {
    orderBy: { position: "asc" },
    select: {
      id: true, originalLineId: true, quantity: true, unitPrice: true, amount: true, cost: true, vatRate: true, vatAmount: true,
      item: { select: { id: true, code: true, name: true, unit: true } },
      returns: { select: { quantity: true } },
    },
  },
} satisfies Prisma.StockDocumentSelect;

const itemSelect = {
  id: true, code: true, name: true, unit: true, quantity: true, stockValue: true,
  category: { select: { id: true, name: true, group: { select: { id: true, name: true } } } },
} satisfies Prisma.StockItemSelect;

router.get("/catalog", async (req, res) => {
  const schoolId = getSchoolId(req);
  const [groups, items] = await Promise.all([
    prisma.stockGroup.findMany({
      where: { schoolId }, orderBy: { name: "asc" },
      select: { id: true, name: true, categories: { orderBy: { name: "asc" }, select: { id: true, name: true } } },
    }),
    prisma.stockItem.findMany({ where: { schoolId }, orderBy: { code: "asc" }, select: itemSelect }),
  ]);
  res.json({ data: { groups, items } });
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
  const input = z.object({
    categoryId: id, name, code: z.string().trim().toUpperCase().regex(/^[A-Z0-9][A-Z0-9-]{0,19}$/),
    unit: z.string().trim().min(1).max(20),
  }).parse(req.body);
  const schoolId = getSchoolId(req);
  const category = await prisma.stockCategory.findFirst({ where: { schoolId, id: input.categoryId }, select: { id: true } });
  if (!category) throw new AppError("Choose a stock category from this school.");
  const item = await prisma.stockItem.create({
    data: { schoolId, categoryId: input.categoryId, name: input.name, code: input.code, unit: input.unit },
    select: itemSelect,
  });
  res.status(201).json({ data: item });
});

router.get("/documents", async (req, res) => {
  const filters = z.object({
    before: z.coerce.number().int().positive().max(2_147_483_647).optional(),
    kind: z.nativeEnum(StockDocumentKind).optional(),
    invoice: z.coerce.number().int().positive().max(2_147_483_647).optional(),
  }).parse(req.query);
  const docs = await prisma.stockDocument.findMany({
    where: {
      schoolId: getSchoolId(req), kind: filters.kind,
      journal: { number: filters.invoice ?? (filters.before ? { lt: filters.before } : undefined) },
    },
    orderBy: { journal: { number: "desc" } },
    take: 31, select: documentSelect,
  });
  res.json({ data: { documents: docs.slice(0, 30), nextBefore: docs.length > 30 ? docs[29].journal.number : null } });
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

type Stock = { id: string; name: string; quantity: Prisma.Decimal; stockValue: Prisma.Decimal };
type DocumentLine = {
  stock: Stock;
  quantity: Prisma.Decimal;
  unitPrice: Prisma.Decimal;
  amount: Prisma.Decimal;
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
  if (new Set(ids).size !== ids.length) throw new AppError("Add each stock item only once per invoice.");
  const stocks = await tx.stockItem.findMany({ where: { schoolId, id: { in: ids } } });
  if (stocks.length !== ids.length) throw new AppError("Choose stock items from this school.");
  const byId = new Map(stocks.map(stock => [stock.id, stock]));
  return input.lines.map(({ itemId, quantity, unitPrice, vatRate, vatAmount }): DocumentLine => {
    const stock = byId.get(itemId)!;
    const amount = rounded(quantity.mul(unitPrice));
    if (amount.equals(0) || amount.greaterThan(maxValue)) throw new AppError("Each invoice line must have a supported positive value.");
    const tax = vatAmount ?? (vatRate ? rounded(amount.mul(vatRate).div(100)) : zero);
    if (tax.greaterThan(amount)) throw new AppError("VAT cannot exceed the line amount.");
    return { stock, quantity, unitPrice, amount, vatRate, vatAmount: tax, cost: input.kind === "PURCHASE" ? amount : outgoingCost(stock, quantity) };
  });
}

async function returnLines(tx: Prisma.TransactionClient, schoolId: string, input: ReturnInput) {
  const original = await tx.stockDocument.findFirst({
    where: { schoolId, id: input.originalId, kind: input.kind === "DEBIT_NOTE" ? "PURCHASE" : "SALE" },
    include: { journal: { select: { postingDate: true } }, lines: { include: { item: true, returns: { select: { quantity: true } } } } },
  });
  if (!original) throw new AppError("Choose an original invoice of the matching type.", 404);
  if (input.postingDate < original.journal.postingDate) throw new AppError("A return cannot be dated before its original invoice.");
  const ids = input.lines.map(line => line.originalLineId);
  if (new Set(ids).size !== ids.length) throw new AppError("Add each original invoice line only once.");
  const originalById = new Map(original.lines.map(line => [line.id, line]));
  const lines = input.lines.map(({ originalLineId, quantity }): DocumentLine => {
    const line = originalById.get(originalLineId);
    if (!line) throw new AppError("Every returned item must belong to the selected invoice.");
    const alreadyReturned = line.returns.reduce((sum, row) => sum.plus(row.quantity), zero);
    const cumulative = alreadyReturned.plus(quantity);
    if (cumulative.greaterThan(line.quantity)) throw new AppError(`Return quantity exceeds the unreturned quantity for ${line.item.name}.`, 409);
    const proration = (value: Prisma.Decimal) => rounded(value.mul(cumulative).div(line.quantity))
      .minus(rounded(value.mul(alreadyReturned).div(line.quantity)));
    return {
      stock: line.item, quantity, unitPrice: line.unitPrice, amount: proration(line.amount), originalLineId,
      vatRate: line.vatRate, vatAmount: proration(line.vatAmount),
      cost: input.kind === "DEBIT_NOTE" ? outgoingCost(line.item, quantity) : proration(line.cost),
    };
  });
  return { original, lines };
}

router.post(["/documents", "/documents/with-vat"], financeWrite, async (req, res) => {
  const input = postingSchema.parse(req.body);
  const schoolId = getSchoolId(req);
  assertPostingDate(input.postingDate);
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
    let originalId: string | undefined;
    let lines: DocumentLine[];
    if (isReturn(input)) {
      const returned = await returnLines(tx, schoolId, input);
      partyLedgerId = returned.original.partyLedgerId;
      originalId = returned.original.id;
      lines = returned.lines;
    } else {
      const party = await tx.accountingLedger.findFirst({
        where: {
          id: input.partyLedgerId, schoolId, inventoryRole: null,
          group: input.kind === "PURCHASE" ? LedgerGroup.CURRENT_LIABILITIES : LedgerGroup.CURRENT_ASSETS,
        },
      });
      if (!party) throw new AppError(input.kind === "PURCHASE" ? "Choose a supplier payable ledger." : "Choose a customer receivable ledger.");
      partyLedgerId = party.id;
      lines = await invoiceLines(tx, schoolId, input);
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
    const document = await tx.stockDocument.create({
      data: { schoolId, journalId: journal.id, kind: input.kind, partyLedgerId, originalId, externalRef: input.externalRef || null, total, vatAmount },
    });

    const incoming = input.kind === "PURCHASE" || input.kind === "CREDIT_NOTE";
    for (const { stock, quantity, cost } of lines) {
      const balance = incoming ? stock.quantity.plus(quantity) : stock.quantity.minus(quantity);
      const value = incoming ? stock.stockValue.plus(cost) : stock.stockValue.minus(cost);
      if (balance.greaterThan(maxQuantity) || value.greaterThan(maxValue)) throw new AppError(`Stock balance exceeds the supported limit for ${stock.name}.`);
      await tx.stockItem.update({ where: { id: stock.id }, data: { quantity: balance, stockValue: value } });
    }
    await tx.stockDocumentLine.createMany({
      data: lines.map(({ stock, quantity, unitPrice, amount, cost, vatRate, vatAmount, originalLineId }, position) => ({
        schoolId, documentId: document.id, itemId: stock.id, quantity, unitPrice, amount, cost, vatRate, vatAmount, originalLineId, position,
      })),
    });
    return {
      document: await tx.stockDocument.findUniqueOrThrow({ where: { id: document.id }, select: documentSelect }),
      created: true,
    };
  }, { timeout: 15000 });
  res.status(result.created ? 201 : 200).json({ data: result.document });
});

export default router;
