import { journalSelect } from "../../accounting/accounting.service";
import { feeReceiptPartiesSelect } from "../payments/feeReceiptSnapshot.service";
import { Prisma } from "@prisma/client";

export function findYear(tx: Prisma.TransactionClient, schoolId: string, academicYearId: string) {
  return tx.academicYear.findFirst({
    where: { id: academicYearId, schoolId }, select: { yearBS: true },
  });
}

export function listRecognitionPayments(tx: Prisma.TransactionClient, academicYearId: string, month: string) {
  return tx.feePayment.findMany({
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
}

export function findClearingLedger(tx: Prisma.TransactionClient, schoolId: string) {
  return tx.accountingLedger.findUnique({
    where: { schoolId_feeRole: { schoolId, feeRole: "RECEIPTS_CLEARING" } }, select: { id: true },
  });
}

export function findReceiptDates(tx: Prisma.TransactionClient, schoolId: string, receiptNumbers: string[], clearingId: string) {
  return tx.accountingJournal.findMany({
    where: {
      schoolId, kind: { in: ["RECEIPT","JOURNAL"] }, feeReceiptNumber: { in: receiptNumbers },
      lines: { some: { ledgerId: clearingId, credit: { gt: 0 } } },
    },
    select: { postingDate: true, feeReceiptNumber: true },
  });
}

export function findIncomeLedger(tx: Prisma.TransactionClient, schoolId: string, feeCategoryId: string) {
  return tx.accountingLedger.findUnique({
    where: { schoolId_feeIncomeCategoryId: { schoolId, feeIncomeCategoryId: feeCategoryId } },
  });
}

export function listIncomeLedgerCodes(tx: Prisma.TransactionClient, schoolId: string, prefix: string) {
  return tx.accountingLedger.findMany({
    where: { schoolId, code: { startsWith: prefix } }, select: { code: true },
  });
}

export function createIncomeLedger(tx: Prisma.TransactionClient, data: Prisma.AccountingLedgerUncheckedCreateInput) {
  return tx.accountingLedger.create({
    data: data,
  });
}

export function findRecognitionRequest(tx: Prisma.TransactionClient, schoolId: string, requestKey: string) {
  return tx.accountingJournal.findUnique({
    where: { schoolId_requestKey: { schoolId, requestKey } },
    select: journalSelect,
  });
}

export function sumClearingBalance(tx: Prisma.TransactionClient, schoolId: string, clearingId: string, postingDate: string) {
  return tx.accountingLine.aggregate({
    where: { schoolId, ledgerId: clearingId, journal: { postingDate: { lte: postingDate } } },
    _sum: { credit: true, debit: true },
  });
}

export function linkRecognizedPayments(tx: Prisma.TransactionClient, paymentIds: string[], journalId: string) {
  return tx.feePayment.updateMany({
    where: { id: { in: paymentIds } },
    data: { recognitionJournalId: journalId },
  });
}

// Automatic backdated entries must leave the clearing account non-negative on
// every subsequent posted day, including days with manual clearing adjustments.
export async function minimumLaterClearingBalance(tx:Prisma.TransactionClient,schoolId:string,ledgerId:string,date:string) {
  const rows=await tx.$queryRaw<{minimum:Prisma.Decimal|null}[]>`
    WITH movements AS (
      SELECT j.posting_date, SUM(l.credit-l.debit) AS movement
      FROM accounting_lines l JOIN accounting_journals j ON j.id=l.journal_id AND j.school_id=l.school_id
      WHERE l.school_id=${schoolId} AND l.ledger_id=${ledgerId} GROUP BY j.posting_date
    ), running AS (
      SELECT posting_date,SUM(movement) OVER(ORDER BY posting_date) AS balance FROM movements
    ) SELECT MIN(balance) AS minimum FROM running WHERE posting_date>=${date}
  `;
  return rows[0]?.minimum??null;
}
