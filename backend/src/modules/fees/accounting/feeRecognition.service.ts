import * as repository from "./feeRecognition.repository";
import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import { NotFoundError } from "../../../errors/NotFoundError";
import { BusinessRuleError } from "../../../errors/BusinessRuleError";
import { ConflictError } from "../../../errors/ConflictError";
import { assertPostingDate,createJournal } from "../../accounting/accounting.service";
import { addDaysBS } from "../../calendar/bsRange.service";
import { nepaliMonths } from "../billing/feeObligations.service";
import { feeReceiptParties } from "../payments/feeReceiptSnapshot.service";
import { normalizeReceiptDate,todayInNepalBS } from "../payments/feeReceiptDate.service";

export interface FeeRecognitionPeriod {
  schoolId: string;
  academicYearId: string;
  month: string;
}

export type RecognitionOptions = { today?: string; notBefore?: string; postingDate?: string; receiptNumber?: string; automatic?: boolean };
const zero = new Prisma.Decimal(0);
const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const recognitionKey = (fingerprint: string) => `fee-recognition:${fingerprint}`;

export async function previewFeeRecognition(tx: Prisma.TransactionClient, period: FeeRecognitionPeriod, options: RecognitionOptions = {}) {
  const { schoolId, academicYearId, month } = period;
  const year = await repository.findYear(tx, schoolId, academicYearId);
  if (!year) throw new NotFoundError("Academic year not found");
  const monthNumber = nepaliMonths.indexOf(month) + 1;
  if (!monthNumber || !/^\d{4}$/.test(year.yearBS)) throw new BusinessRuleError("Choose a valid academic year and fee month.");
  const firstOfNext = monthNumber === 12 ? `${Number(year.yearBS) + 1}/01/01`
    : `${year.yearBS}/${String(monthNumber + 1).padStart(2, "0")}/01`;
  assertPostingDate(firstOfNext);
  const periodEnd = addDaysBS(firstOfNext, -1);
  const today = options.today ?? todayInNepalBS();
  const closed = periodEnd < today;
  const payments = await repository.listRecognitionPayments(tx, academicYearId, month);
  const clearing = await repository.findClearingLedger(tx, schoolId);
  const pending = payments.filter(payment => !payment.deletedAt && !payment.recognitionJournal);
  const receiptNumbers = [...new Set(pending.flatMap(payment => payment.receiptNumber ? [payment.receiptNumber] : []))];
  const receipts = clearing && receiptNumbers.length ? await repository.findReceiptDates(tx, schoolId, receiptNumbers, clearing.id) : [];
  const dates = new Map(receipts.map(receipt => [receipt.feeReceiptNumber, receipt.postingDate]));
  const postingDates = new Set<string>();
  const categories = new Map<string, { feeCategoryId: string; name: string; amount: Prisma.Decimal }>();
  const selected: { id: string; receiptNumber: string; amount: string; feeCategoryId: string }[] = [];
  let postingDate = periodEnd;
  let legacyTotal = zero;
  let futureReceiptTotal = zero;
  let total = zero;
  for (const payment of pending) {
    if(options.receiptNumber && payment.receiptNumber !== options.receiptNumber) continue;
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
    // A late receipt is recognized no earlier than its recording date.
    const eligibleDate = receiptDate > periodEnd ? receiptDate : periodEnd;
    if(options.notBefore && eligibleDate < options.notBefore) continue;
    if(options.postingDate && eligibleDate !== options.postingDate) continue;
    postingDates.add(eligibleDate);
    if (eligibleDate > postingDate) postingDate = eligibleDate;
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
  return { data, selected, clearingId: clearing?.id, postingDates: [...postingDates].sort() };
}

async function incomeLedger(tx: Prisma.TransactionClient, schoolId: string, feeCategoryId: string, name: string) {
  const mapped = await repository.findIncomeLedger(tx, schoolId, feeCategoryId);
  if (mapped) return mapped.id;
  const prefix = `FEE-${digest(feeCategoryId).slice(0, 8).toUpperCase()}`;
  const existing = await repository.listIncomeLedgerCodes(tx, schoolId, prefix);
  const used = new Set(existing.map(row => row.code));
  let code = prefix;
  for (let suffix = 2; used.has(code); suffix++) code = `${prefix}-${suffix}`;
  const ledger = await repository.createIncomeLedger(tx, { schoolId, feeIncomeCategoryId: feeCategoryId, code, name: `${name.slice(0, 93)} Income`, group: "DIRECT_INCOME" });
  return ledger.id;
}

/** Caller holds the school's books lock so receipts, corrections and recognition post in order. */
export async function recognizeFeeMonth(
  tx: Prisma.TransactionClient, period: FeeRecognitionPeriod, fingerprint: string, createdById: string, options: RecognitionOptions = {},
) {
  const { schoolId } = period;
  const requestKey = recognitionKey(fingerprint);
  const prior = await repository.findRecognitionRequest(tx, schoolId, requestKey);
  if (prior) return { journal: prior, created: false };

  const { data, selected, clearingId } = await previewFeeRecognition(tx, period, options);
  if (!data.closed) throw new ConflictError("Recognize fees after the selected month ends.");
  if (data.fingerprint !== fingerprint) throw new ConflictError("The fee receipts changed. Refresh the preview before posting.");
  if (!selected.length || !clearingId) throw new ConflictError("There are no linked receipts ready to recognize for this month.");

  const total = new Prisma.Decimal(data.total);
  // Manual clearing entries can consume the available credit. Keep the ledger from going into debit.
  const balance = await repository.sumClearingBalance(tx, schoolId, clearingId, data.postingDate);
  if ((balance._sum.credit ?? zero).minus(balance._sum.debit ?? zero).lessThan(total)) {
    throw new ConflictError("The clearing balance does not cover this batch. Review existing clearing entries before posting.");
  }
  if(options.automatic) {
    const minimum=await repository.minimumLaterClearingBalance(tx,schoolId,clearingId,data.postingDate);
    if(minimum!==null && minimum.lessThan(total)) throw new ConflictError("Automatic recognition would overdraw the clearing account on a later date. Review its entries.");
  }
  const lines = [{ ledgerId: clearingId, debit: total, credit: zero }];
  for (const category of data.categories) {
    const ledgerId = await incomeLedger(tx, schoolId, category.feeCategoryId, category.name);
    lines.push({ ledgerId, debit: zero, credit: new Prisma.Decimal(category.amount) });
  }
  const journal = await createJournal(tx, {
    schoolId, kind: "JOURNAL", postingDate: data.postingDate, narration: `${options.automatic ? "Automatically recognize school fees" : "Recognize school fees"} · ${data.month} ${data.year}`,
    createdById, requestKey, requestHash: fingerprint, lines,
  });
  await repository.linkRecognizedPayments(tx, selected.map(payment => payment.id), journal.id);
  if(options.automatic) await tx.auditLog.create({data:{userId:createdById,action:"FEE_INCOME_AUTO_RECOGNIZED",entity:"AccountingJournal",entityId:journal.id,detail:{systemGenerated:true,academicYearId:period.academicYearId,month:period.month,postingDate:data.postingDate,amount:data.total,linkedPayments:selected.length}}});
  return { journal, created: true };
}
