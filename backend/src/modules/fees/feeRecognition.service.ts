import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import { AppError } from "../../errors/errorHandler";
import { assertPostingDate, createJournal, journalSelect } from "../accounting/accounting.service";
import { addDaysBS } from "../calendar/bsRange.service";
import { nepaliMonths } from "./feeObligations.service";
import { feeReceiptParties, feeReceiptPartiesSelect } from "./feeReceiptSnapshot.service";
import { normalizeReceiptDate, todayInNepalBS } from "./feeReceiptDate.service";

export interface FeeRecognitionPeriod {
  schoolId: string;
  academicYearId: string;
  month: string;
}

const zero = new Prisma.Decimal(0);
const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const recognitionKey = (fingerprint: string) => `fee-recognition:${fingerprint}`;

export async function previewFeeRecognition(tx: Prisma.TransactionClient, period: FeeRecognitionPeriod) {
  const { schoolId, academicYearId, month } = period;
  const year = await tx.academicYear.findFirst({
    where: { id: academicYearId, schoolId }, select: { yearBS: true },
  });
  if (!year) throw new AppError("Academic year not found", 404);
  const monthNumber = nepaliMonths.indexOf(month) + 1;
  if (!monthNumber || !/^\d{4}$/.test(year.yearBS)) throw new AppError("Choose a valid academic year and fee month.");
  const firstOfNext = monthNumber === 12 ? `${Number(year.yearBS) + 1}/01/01`
    : `${year.yearBS}/${String(monthNumber + 1).padStart(2, "0")}/01`;
  assertPostingDate(firstOfNext);
  const periodEnd = addDaysBS(firstOfNext, -1);
  const today = todayInNepalBS();
  const closed = periodEnd < today;
  const payments = await tx.feePayment.findMany({
    where: { academicYearId, paidMonth: month, amount: { gt: 0 },
      OR: [{ deletedAt: null }, { recognitionJournalId: { not: null } }] },
    orderBy: { id: "asc" },
    select: {
      ...feeReceiptPartiesSelect,
      id: true, amount: true, receiptNumber: true, paymentDate: true, deletedAt: true, feeCategoryId: true,
      recognitionJournal: { select: { id: true, number: true, fiscalRef: true, postingDate: true } },
      feeCategory: { select: { name: true } },
    },
  });
  const clearing = await tx.accountingLedger.findUnique({
    where: { schoolId_feeRole: { schoolId, feeRole: "RECEIPTS_CLEARING" } }, select: { id: true },
  });
  const pending = payments.filter(payment => !payment.deletedAt && !payment.recognitionJournal);
  const receiptNumbers = [...new Set(pending.flatMap(payment => payment.receiptNumber ? [payment.receiptNumber] : []))];
  const receipts = clearing && receiptNumbers.length ? await tx.accountingJournal.findMany({
    where: {
      schoolId, kind: "RECEIPT", feeReceiptNumber: { in: receiptNumbers },
      lines: { some: { ledgerId: clearing.id, credit: { gt: 0 } } },
    },
    select: { postingDate: true, feeReceiptNumber: true },
  }) : [];
  const dates = new Map(receipts.map(receipt => [receipt.feeReceiptNumber, receipt.postingDate]));
  const categories = new Map<string, { feeCategoryId: string; name: string; amount: Prisma.Decimal }>();
  const selected: { id: string; receiptNumber: string; amount: string; feeCategoryId: string }[] = [];
  let postingDate = periodEnd;
  let legacyTotal = zero;
  let futureReceiptTotal = zero;
  let total = zero;
  for (const payment of pending) {
    const amount = new Prisma.Decimal(payment.amount).toDecimalPlaces(2);
    const receiptDate = dates.get(payment.receiptNumber);
    if (!receiptDate) {
      legacyTotal = legacyTotal.plus(amount);
      continue;
    }
    if (receiptDate > today) {
      futureReceiptTotal = futureReceiptTotal.plus(amount);
      continue;
    }
    if (receiptDate > postingDate) postingDate = receiptDate;
    const category = categories.get(payment.feeCategoryId) ?? {
      feeCategoryId: payment.feeCategoryId, name: payment.feeCategory.name, amount: zero,
    };
    category.amount = category.amount.plus(amount);
    categories.set(category.feeCategoryId, category);
    selected.push({ id: payment.id, receiptNumber: payment.receiptNumber, amount: amount.toFixed(2), feeCategoryId: payment.feeCategoryId });
    total = total.plus(amount);
  }
  const lines = [...categories.values()].map(line => ({ ...line, amount: line.amount.toFixed(2) }));
  const vouchers = new Map<string, { number: number; fiscalRef: string | null; postingDate: string; receipts: Set<string> }>();
  let recognized = zero;
  for (const payment of payments) {
    if (!payment.recognitionJournal) continue;
    if (!payment.deletedAt) recognized = recognized.plus(new Prisma.Decimal(payment.amount).toDecimalPlaces(2));
    const { id, number, fiscalRef, postingDate } = payment.recognitionJournal;
    const batch = vouchers.get(id) ?? { number, fiscalRef, postingDate, receipts: new Set<string>() };
    if (payment.receiptNumber) batch.receipts.add(payment.receiptNumber);
    vouchers.set(id, batch);
  }
  const selectedReceipts = new Set(selected.map(payment => payment.receiptNumber));
  const linkedReceipts = new Set([...selectedReceipts, ...[...vouchers.values()].flatMap(voucher => [...voucher.receipts])]);
  const receiptParties = new Map<string, ReturnType<typeof feeReceiptParties> & { paymentDate: string }>();
  for (const payment of payments) {
    if (linkedReceipts.has(payment.receiptNumber) && !receiptParties.has(payment.receiptNumber)) {
      receiptParties.set(payment.receiptNumber, {
        ...feeReceiptParties(payment),
        paymentDate: normalizeReceiptDate(payment.paymentDate),
      });
    }
  }
  const fingerprint = digest({ ...period, postingDate, selected });
  const data = {
    closed, month, year: year.yearBS, periodEnd, postingDate, total: total.toFixed(2), recognized: recognized.toFixed(2),
    legacyTotal: legacyTotal.toFixed(2), futureReceiptTotal: futureReceiptTotal.toFixed(2), categories: lines,
    receiptNumbers: [...selectedReceipts], receiptParties: Object.fromEntries(receiptParties), fingerprint,
    vouchers: [...vouchers.values()].sort((a, b) => b.number - a.number)
      .map(voucher => ({ ...voucher, receipts: [...voucher.receipts] })),
  };
  return { data, selected, clearingId: clearing?.id };
}

async function incomeLedger(tx: Prisma.TransactionClient, schoolId: string, feeCategoryId: string, name: string) {
  const mapped = await tx.accountingLedger.findUnique({
    where: { schoolId_feeIncomeCategoryId: { schoolId, feeIncomeCategoryId: feeCategoryId } },
  });
  if (mapped) return mapped.id;
  const prefix = `FEE-${digest(feeCategoryId).slice(0, 8).toUpperCase()}`;
  const existing = await tx.accountingLedger.findMany({
    where: { schoolId, code: { startsWith: prefix } }, select: { code: true },
  });
  const used = new Set(existing.map(row => row.code));
  let code = prefix;
  for (let suffix = 2; used.has(code); suffix++) code = `${prefix}-${suffix}`;
  const ledger = await tx.accountingLedger.create({
    data: { schoolId, feeIncomeCategoryId: feeCategoryId, code, name: `${name.slice(0, 93)} Income`, group: "DIRECT_INCOME" },
  });
  return ledger.id;
}

/** Caller holds the school's books lock so receipts, corrections and recognition post in order. */
export async function recognizeFeeMonth(
  tx: Prisma.TransactionClient, period: FeeRecognitionPeriod, fingerprint: string, createdById: string,
) {
  const { schoolId } = period;
  const requestKey = recognitionKey(fingerprint);
  const prior = await tx.accountingJournal.findUnique({
    where: { schoolId_requestKey: { schoolId, requestKey } },
    select: journalSelect,
  });
  if (prior) return { journal: prior, created: false };

  const { data, selected, clearingId } = await previewFeeRecognition(tx, period);
  if (!data.closed) throw new AppError("Recognize fees after the selected month ends.", 409);
  if (data.fingerprint !== fingerprint) throw new AppError("The fee receipts changed. Refresh the preview before posting.", 409);
  if (!selected.length || !clearingId) throw new AppError("There are no linked receipts ready to recognize for this month.", 409);

  const total = new Prisma.Decimal(data.total);
  // Manual clearing entries can consume the available credit. Keep the ledger from going into debit.
  const balance = await tx.accountingLine.aggregate({
    where: { schoolId, ledgerId: clearingId, journal: { postingDate: { lte: data.postingDate } } },
    _sum: { credit: true, debit: true },
  });
  if ((balance._sum.credit ?? zero).minus(balance._sum.debit ?? zero).lessThan(total)) {
    throw new AppError("The clearing balance does not cover this batch. Review existing clearing entries before posting.", 409);
  }
  const lines = [{ ledgerId: clearingId, debit: total, credit: zero }];
  for (const category of data.categories) {
    const ledgerId = await incomeLedger(tx, schoolId, category.feeCategoryId, category.name);
    lines.push({ ledgerId, debit: zero, credit: new Prisma.Decimal(category.amount) });
  }
  const journal = await createJournal(tx, {
    schoolId, kind: "JOURNAL", postingDate: data.postingDate, narration: `Recognize school fees · ${data.month} ${data.year}`,
    createdById, requestKey, requestHash: fingerprint, lines,
  });
  await tx.feePayment.updateMany({
    where: { id: { in: selected.map(payment => payment.id) } },
    data: { recognitionJournalId: journal.id },
  });
  return { journal, created: true };
}
