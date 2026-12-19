import type { VoucherKind } from "@prisma/client";
import { Prisma } from "@prisma/client";

export const journalSelect = {
  id: true,
  kind: true,
  number: true, fiscalRef: true,
  postingDate: true,
  narration: true,
  feeReceiptNumber: true,
  createdAt: true,
  createdBy: { select: { email: true } },
  lines: {
    orderBy: { position: "asc" },
    select: { ledger: { select: { id: true, code: true, name: true } }, debit: true, credit: true },
  },
} satisfies Prisma.AccountingJournalSelect;

export function lockSchool(tx: Prisma.TransactionClient, schoolId: string) {
  return tx.$queryRaw`SELECT id FROM schools WHERE id = ${schoolId} FOR UPDATE`;
}

export function findLatestVoucher(tx: Prisma.TransactionClient, schoolId: string) {
  return tx.accountingJournal.findFirst({
    where: { schoolId: schoolId }, orderBy: { number: "desc" }, select: { number: true },
  });
}

export function findLatestFiscalReference(tx: Prisma.TransactionClient, schoolId: string, kind: VoucherKind, prefix: string) {
  return tx.accountingJournal.findFirst({
    where: { schoolId: schoolId, kind: kind, fiscalRef: { startsWith: prefix } },
    orderBy: { number: "desc" }, select: { fiscalRef: true },
  });
}

export function createVoucher(tx: Prisma.TransactionClient, data: Prisma.AccountingJournalUncheckedCreateInput) {
  return tx.accountingJournal.create({
    data: data,
  });
}

export function recordVoucherLines(tx: Prisma.TransactionClient, data: Prisma.AccountingLineCreateManyInput[]) {
  return tx.accountingLine.createMany({
    data: data,
  });
}

export function findVoucher(tx: Prisma.TransactionClient, id: string) {
  return tx.accountingJournal.findUniqueOrThrow({ where: { id: id }, select: journalSelect });
}

export function findLiquidShortage(tx: Prisma.TransactionClient, schoolId: string, ledgerId: string, postingDate: string, withdrawal: Prisma.Decimal) {
  return tx.$queryRaw<{ date: string; balance: Prisma.Decimal }[]>`
    WITH movements AS (
      SELECT journal.posting_date AS date, journal.number, SUM(line.debit - line.credit) AS change
      FROM accounting_lines line
      JOIN accounting_journals journal ON journal.id = line.journal_id AND journal.school_id = line.school_id
      WHERE line.school_id = ${schoolId} AND line.ledger_id = ${ledgerId}
      GROUP BY journal.posting_date, journal.number
    ), opening AS (
      SELECT COALESCE(SUM(change), 0) AS balance FROM movements WHERE date <= ${postingDate}
    ), balances AS (
      SELECT ${postingDate}::text AS date, 0 AS number, balance FROM opening
      UNION ALL
      SELECT date, number, opening.balance + SUM(change) OVER (ORDER BY date, number ROWS UNBOUNDED PRECEDING)
      FROM movements CROSS JOIN opening WHERE date > ${postingDate}
    )
    SELECT date, balance FROM balances WHERE balance < ${withdrawal} ORDER BY date, number LIMIT 1
  `;
}
