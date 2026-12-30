import { z } from "zod";
import { LedgerGroup,Prisma,VoucherKind } from "@prisma/client";
import { nepaliMonths } from "../fees/billing/feeObligations.service";

export const ledgerInput = z.object({
  code: z.string().trim().toUpperCase().regex(/^[A-Z0-9][A-Z0-9-]{0,15}$/),
  name: z.string().trim().min(1).max(100),
  group: z.nativeEnum(LedgerGroup),
});

export const money = z.string().regex(/^\d{1,14}(?:\.\d{1,2})?$/).transform(value => new Prisma.Decimal(value));

export const header = z.object({
  postingDate: z.string().regex(/^\d{4}\/\d{2}\/\d{2}$/),
  narration: z.string().trim().min(1).max(500),
  requestKey: z.string().uuid(),
});

export const voucher = header.extend({
  kind: z.enum(["PAYMENT", "CONTRA", "RECEIPT"]),
  fromLedgerId: z.string().min(1).max(64),
  toLedgerId: z.string().min(1).max(64),
  amount: money,
});

export const manualJournal = header.extend({
  kind: z.literal("JOURNAL"),
  lines: z.array(z.object({
    ledgerId: z.string().min(1).max(64),
    debit: money,
    credit: money,
  })).min(2).max(30),
});

export const posting = z.union([voucher, manualJournal]);

export const reportingDate = z.string().regex(/^\d{4}\/\d{2}\/\d{2}$/);

export const feeRecognitionPeriod = z.object({
  academicYearId: z.string().min(1),
  month: z.string().refine(month => nepaliMonths.includes(month), "Choose a valid fee month."),
});

export const statementRangeSchema = z.object({ from: reportingDate, to: reportingDate });

export const postRecognitionSchema = feeRecognitionPeriod.extend({
  fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
});

export const listLedgersSchema = z.object({ asOf: reportingDate.optional() });

export const updateLedgerSchema = ledgerInput.extend({ confirmReclassification: z.boolean().optional() });

export const listJournalsSchema = z.object({ before: z.coerce.number().int().positive().max(2_147_483_647).optional() });

export const dayBookSchema = z.object({ date: reportingDate });
export const dayBookRegisterSchema = statementRangeSchema.extend({
  kind: z.nativeEnum(VoucherKind).optional(),
  search: z.string().trim().max(120).optional(),
  beforeDate: reportingDate.optional(),
  beforeNumber: z.coerce.number().int().positive().max(2_147_483_647).optional(),
}).refine(q => !!q.beforeDate === !!q.beforeNumber, "Provide both parts of the day-book page cursor.");

export const feeClearingSchema = z.object({
  date: reportingDate, page: z.coerce.number().int().min(1).max(100_000).default(1),
});

export const billsSchema = z.object({ asOf: reportingDate });

export const billActivitySchema = z.object({
  asOf: reportingDate, ledgerId: z.string().min(1).max(64), side: z.enum(["payable", "receivable"]),
  before: z.coerce.number().int().positive().max(2_147_483_647).optional(),
});

export const ledgerStatementSchema = z.object({ date: reportingDate, ledgerId: z.string().min(1).max(64) });

export const matchBankReceiptSchema = z.object({
  statementReference: z.string().trim().min(1).max(120),
  statementDate: reportingDate,
  feeReceiptNumber: z.string().trim().min(1).max(100),
  amount: money.refine(value => value.gt(0), "Enter a positive bank deposit amount."),
});
