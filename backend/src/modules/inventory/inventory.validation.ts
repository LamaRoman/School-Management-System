import { Prisma, StockDocumentKind } from "@prisma/client";
import { z } from "zod";
import { BusinessRuleError } from "../../errors/BusinessRuleError";

const name = z.string().trim().min(1).max(100);

const id = z.string().min(1).max(64);

const quantity = z.string().regex(/^\d{1,9}(?:\.\d{1,3})?$/).transform(value => new Prisma.Decimal(value))
  .refine(value => value.greaterThan(0), "Quantity must be positive");

const price = z.string().regex(/^\d{1,11}(?:\.\d{1,2})?$/).transform(value => new Prisma.Decimal(value))
  .refine(value => value.greaterThan(0), "Unit price must be positive");

const vatRateInput = z.string().regex(/^\d{1,3}(?:\.\d{1,2})?$/).transform(value => new Prisma.Decimal(value))
  .refine(value => value.greaterThan(0) && value.lessThanOrEqualTo(100), "Enter a VAT rate between 0 and 100 percent.");

const vatAmountInput = z.string().regex(/^\d{1,14}(?:\.\d{1,2})?$/).transform(value => new Prisma.Decimal(value));

const stockUnit = z.string().trim().min(1).max(20).refine(unit => /\p{L}/u.test(unit), "Enter a unit such as piece, pair, or kg.");

export const openingStockInput = z.object({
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

export const invoiceSchema = header.extend({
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

export const returnSchema = header.extend({
  kind: z.enum(["DEBIT_NOTE", "CREDIT_NOTE"]),
  originalId: id,
  lines: z.array(z.object({ originalLineId: id, quantity })).min(1).max(50),
});

export const itemClassification = z.object({ groupId: id.nullish(), categoryId: id.nullish() });

export const postingSchema = z.union([invoiceSchema, returnSchema]);

export const createGroupSchema = z.object({ name });

export const createCategorySchema = z.object({ groupId: id, name });

export const createItemSchema = itemClassification.extend({
  name, code: z.string().trim().toUpperCase().regex(/^[A-Z0-9][A-Z0-9-]{0,19}$/),
  unit: stockUnit.optional(), opening: z.never({ invalid_type_error: "Record opening stock from the item row after creating it." }).optional(),
});

export const updateItemSchema = itemClassification.extend({ name: name.optional() })
  .refine(value => value.name !== undefined || value.groupId !== undefined || value.categoryId !== undefined, {
    message: "Enter the item name or choose its group and category.",
  });

export const recordOpeningSchema = openingStockInput.extend({ unit: stockUnit });

export const createPartySchema = z.object({ kind: z.enum(["PURCHASE", "SALE"]), name });

export const listDocumentsSchema = z.object({
  before: z.coerce.number().int().positive().max(2_147_483_647).optional(),
  kind: z.nativeEnum(StockDocumentKind).optional(),
  externalRef: z.string().trim().min(1).max(100).optional(),
  fiscalRef: z.string().trim().max(50).optional(),
  invoice: z.coerce.number().int().positive().max(2_147_483_647).optional(),
});

export const settlementOptionsSchema = z.object({
  partyLedgerId: id,
  kind: z.enum(["PAYMENT", "RECEIPT"]),
  before: z.coerce.number().int().positive().max(2_147_483_647).optional(),
});

export const settleDocumentSchema = z.object({
  ledgerId: id, amount: price, postingDate: z.string(), requestKey: z.string().uuid(),
  kind: z.enum(["PAYMENT", "RECEIPT"]),
  partyLedgerId: id.optional(),
  narration: z.string().trim().max(350).optional(),
});


export const studentStockScopeSchema = z.object({ studentId: id, academicYearId: id });
export const listStudentIssuesSchema = studentStockScopeSchema.extend({ feeCategoryId: id.optional(), before: z.coerce.number().int().positive().max(2_147_483_647).optional() });
export const studentIssueSchema = studentStockScopeSchema.extend({
  requestKey: z.string().uuid(),
  lines: z.array(z.object({ itemId: id, quantity, unitPrice: price, vatRate: vatRateInput.optional() })).min(1).max(50),
});
export const studentReturnSchema = studentStockScopeSchema.extend({
  requestKey: z.string().uuid(),
  reason: z.string().trim().min(1).max(250),
  unpaidOnly: z.boolean().optional(),
  lines: z.array(z.object({ originalLineId: id, quantity })).min(1).max(50),
});

export const studentExchangeSchema = studentReturnSchema.extend({
  replacements: studentIssueSchema.shape.lines,
});
export const studentCreditRefundSchema = studentStockScopeSchema.extend({
  requestKey: z.string().uuid(), reason: z.string().trim().min(1).max(250),
  ledgerId: id, amount: price,
});

export function decodeEvidence(value?: string) {
  if (!value) return {};
  const match = /^data:(application\/pdf|image\/png|image\/jpeg);base64,/.exec(value);
  if (!match) throw new BusinessRuleError("Choose a PDF, PNG or JPEG.");
  const data = value.slice(match[0].length);
  const evidence = Buffer.from(data, "base64");
  const [evidenceType, magic] = match[1] === "application/pdf" ? ["pdf", "255044462d"]
    : match[1] === "image/png" ? ["png", "89504e470d0a1a0a"] : ["jpg", "ffd8ff"];
  if (evidence.length > 2097152 || evidence.toString("base64") !== data ||
    !evidence.subarray(0, magic.length / 2).equals(Buffer.from(magic, "hex"))) {
    throw new BusinessRuleError("Choose a valid PDF, PNG or JPEG up to 2 MB.");
  }
  return { evidence, evidenceType };
}
