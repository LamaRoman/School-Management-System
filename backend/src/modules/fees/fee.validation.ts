import { z } from "zod";
import { Prisma } from "@prisma/client";
import { BusinessRuleError } from "../../errors/BusinessRuleError";
import { nepaliMonths } from "./billing/feeObligations.service";
import { todayInNepalBS } from "./payments/feeReceiptDate.service";

const feeAmount = z.number().min(0).max(500_000)
  .refine(amount => new Prisma.Decimal(amount).decimalPlaces() <= 2, "Use at most two decimal places for fees");

const effectiveMonthInput = z.string().refine(month => nepaliMonths.includes(month), "Choose a valid effective month.")
  .transform(month => nepaliMonths.indexOf(month) + 1);

function effectiveMonth(value: unknown) {
  return value === undefined ? Number(todayInNepalBS().split("/")[1]) : effectiveMonthInput.parse(value);
}

export const structureEntry = z.object({
  feeCategoryId: z.string().min(1),
  amount: feeAmount,
  frequency: z.enum(["MONTHLY", "ANNUAL", "ONE_TIME", "PER_EXAM"]),
  examTypeId: z.string().optional(),
}).refine(entry => entry.frequency !== "PER_EXAM" || Boolean(entry.examTypeId), {
  message: "Select an exam for each per-exam fee",
  path: ["examTypeId"],
}).refine(entry => entry.frequency === "PER_EXAM" || entry.examTypeId === undefined, {
  message: "Only per-exam fees can specify an exam",
  path: ["examTypeId"],
}).transform(({ feeCategoryId, amount, frequency, examTypeId }) => ({ feeCategoryId, amount, frequency, examTypeId }));

export const structureScope = z.object({
  academicYearId: z.string().min(1),
  gradeId: z.string().min(1),
});

const filter = z.string().trim().min(1).max(150).optional();

export const createCategorySchema = z.object({
  name: z.string().min(1),
  description: z.string().optional(),
});

export const updateCategorySchema = z.object({
  name: z.string().min(1).optional(),
  description: z.string().optional(),
  isActive: z.boolean().optional(),
});

export const replaceStructureSchema = structureScope.extend({
  entries: z.array(structureEntry).max(50),
});

export const saveOverrideSchema = z.object({
  effectiveMonth: z.unknown().optional(),
  studentId: z.string().min(1),
  feeCategoryId: z.string().min(1),
  academicYearId: z.string().min(1),
  discountType: z.enum(["FLAT", "PERCENTAGE"]),
  overrideAmount: feeAmount.optional(),
  discountPercent: z.number().min(0).max(100).optional(),
  reason: z.string().max(500).optional(),
});

export const saveAssignmentSchema = z.object({
  effectiveMonth: z.unknown().optional(),
  studentId: z.string().min(1),
  feeCategoryId: z.string().min(1),
  academicYearId: z.string().min(1),
  amount: feeAmount,
  frequency: z.enum(["MONTHLY", "ANNUAL", "ONE_TIME"]),
});

export const issueNoticesSchema = z.object({
  dueDate: z.string().optional(),
  studentId: z.string().min(1).optional(), sectionId: z.string().min(1).optional(),
  academicYearId: z.string().min(1), month: z.string().refine(value => nepaliMonths.includes(value)),
}).refine(value => !!value.studentId !== !!value.sectionId);

export const changeNoticeSchema = z.object({
  action: z.enum(["REVISE", "CANCEL"]), reason: z.string().trim().min(1).max(500),
  version: z.number().int().positive(), dueDate: z.string().optional(),
});

export const listNoticesSchema = z.object({
  academicYearId: z.string().min(1), reference: filter, studentId: filter, gradeId: filter, sectionId: filter,
  month: filter, name: filter, before: filter, noticeDate: filter, register: z.literal("1").optional(),
});

export const correctFeeStartSchema = z.object({
  academicYearId: z.string().min(1), feeStartMonth: effectiveMonthInput,
  previousMonth: effectiveMonthInput, reason: z.string().trim().min(1).max(500),
});

export const collectPaymentsSchema = z.object({
  studentId: z.string().min(1),
  academicYearId: z.string().min(1),
  paymentDate: z.string().min(1).max(20),
  paymentMethod: z.string().trim().max(30).optional(),
  remarks: z.string().max(500).optional(),
  noticeReference: z.string().trim().min(1).max(150).optional(),
  externalReceipt: z.string().trim().min(1).max(100).optional(),
  receivedFrom: z.string().trim().max(120).optional(),
  requestKey: z.string().regex(/^[A-Za-z0-9_-]{16,100}$/).optional(),
  confirmedRepeatOf: z.string().trim().min(1).max(100).optional(),
  items: z.array(z.object({
    feeCategoryId: z.string().min(1),
    amount: z.number().positive().max(500_000)
      .refine(value => new Prisma.Decimal(value).decimalPlaces() <= 2, "Use at most two decimal places for fees"),
    paidMonth: z.string().refine(month => nepaliMonths.includes(month), "Choose a valid fee month").optional(),
  })).min(1).max(50),
});

type Query = Record<string, unknown>;

function optionalQueryText(value: unknown) {
  return value ? String(value) : undefined;
}

// Keep month errors behind the existing school and entity checks.
function parseTimelineMonth(value: unknown) {
  if (value === undefined) return undefined;
  const result = effectiveMonthInput.safeParse(value);
  return result.success === true ? result.data : result.error;
}

export function resolveTimelineMonth(month: ReturnType<typeof parseTimelineMonth>) {
  if (month instanceof z.ZodError) throw month;
  return month ?? effectiveMonth(undefined);
}

export function structureQuery(query: Query) {
  return {
    academicYearId: optionalQueryText(query.academicYearId),
    gradeId: optionalQueryText(query.gradeId),
    month: parseTimelineMonth(query.effectiveMonth),
  };
}

export function overrideQuery(query: Query) {
  return {
    studentId: optionalQueryText(query.studentId),
    academicYearId: optionalQueryText(query.academicYearId),
    month: parseTimelineMonth(query.effectiveMonth),
  };
}

export function assignmentQuery(query: Query) {
  const { studentId, academicYearId } = query;
  if (!studentId || !academicYearId) throw new BusinessRuleError("studentId and academicYearId required");
  return {
    studentId: String(studentId),
    academicYearId: String(academicYearId),
    month: parseTimelineMonth(query.effectiveMonth),
  };
}

export function ledgerQuery(query: Query) {
  if (!query.academicYearId) throw new BusinessRuleError("academicYearId required");
  return { academicYearId: String(query.academicYearId), month: parseTimelineMonth(query.effectiveMonth) };
}

export function sectionOverviewQuery({ sectionId, academicYearId, currentMonth }: Query) {
  if (!sectionId || !academicYearId) throw new BusinessRuleError("sectionId and academicYearId required");
  return { sectionId: String(sectionId), academicYearId: String(academicYearId), currentMonth: optionalQueryText(currentMonth) };
}

export function invoiceQuery({ academicYearId, month, headerOnly }: Query) {
  if (!academicYearId || !month) throw new BusinessRuleError("academicYearId and month required");
  return { academicYearId: String(academicYearId), month: String(month), headerOnly: headerOnly === "1" };
}

export function bulkInvoicesQuery({ sectionId, academicYearId, month }: Query) {
  if (!sectionId || !academicYearId || !month) throw new BusinessRuleError("sectionId, academicYearId, and month required");
  return { sectionId: String(sectionId), academicYearId: String(academicYearId), month: String(month) };
}

export function paymentsQuery({ studentId, academicYearId, page = "1", limit = "100" }: Query) {
  return {
    studentId: optionalQueryText(studentId),
    academicYearId: optionalQueryText(academicYearId),
    pageNum: Math.max(1, parseInt(String(page))),
    pageSize: Math.min(500, Math.max(1, parseInt(String(limit)))),
  };
}

export function parseStructure(body: { effectiveMonth?: unknown }) {
  const month = effectiveMonth(body.effectiveMonth);
  return { month, ...structureScope.parse(body), ...structureEntry.parse(body) };
}

export function parseReplacementStructure(body: { effectiveMonth?: unknown }) {
  const month = effectiveMonth(body.effectiveMonth);
  return { month, ...replaceStructureSchema.parse(body) };
}

export function timelineRemovalMonth(query: Query, body?: { effectiveMonth?: unknown }) {
  return effectiveMonth(body?.effectiveMonth ?? query.effectiveMonth);
}

export function parseOverride({ effectiveMonth, ...input }: z.infer<typeof saveOverrideSchema>) {
  return { ...input, month: parseTimelineMonth(effectiveMonth) };
}

export function parseAssignment({ effectiveMonth, ...input }: z.infer<typeof saveAssignmentSchema>) {
  return { ...input, month: parseTimelineMonth(effectiveMonth) };
}

// Correction is a financial write: an explicit, non-blank audit reason is mandatory.
export const correctPaymentSchema = z.object({ reason: z.string().trim().min(1).max(500) }).strict();
