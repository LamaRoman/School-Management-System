import { Prisma, VoucherKind } from "@prisma/client";
import NepaliDate from "nepali-date-converter";
import { AppError } from "../../errors/errorHandler";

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

export function assertPostingDate(postingDate: string) {
  const [year, month, day] = postingDate.split("/").map(Number);
  let validDate = false;
  try {
    validDate = new NepaliDate(year, month - 1, day).format("YYYY/MM/DD") === postingDate;
  } catch {
    // The BS calendar library rejects dates outside its supported range.
  }
  if (!validDate) throw new AppError("Choose a valid Bikram Sambat posting date.");

}

export async function lockBooks(tx: Prisma.TransactionClient, schoolId: string) {
  await tx.$queryRaw`SELECT id FROM schools WHERE id = ${schoolId} FOR UPDATE`;
}

interface PostingLine {
  ledgerId: string;
  debit: Prisma.Decimal;
  credit: Prisma.Decimal;
}

interface Posting {
  schoolId: string;
  kind: VoucherKind;
  postingDate: string;
  narration: string;
  createdById: string;
  requestKey: string;
  requestHash: string;
  settledDocumentId?: string;
  feeReceiptNumber?: string;
  lines: PostingLine[];
}

/** Caller holds the school's books lock. */
export async function createJournal(tx: Prisma.TransactionClient, { lines, ...posting }: Posting) {
  const zero = new Prisma.Decimal(0);
  const debit = lines.reduce((sum, line) => sum.plus(line.debit), zero);
  const credit = lines.reduce((sum, line) => sum.plus(line.credit), zero);
  if (lines.length < 2 || !debit.greaterThan(0) || !debit.equals(credit)) throw new AppError("Voucher must balance.");
  const previous = await tx.accountingJournal.findFirst({
    where: { schoolId: posting.schoolId }, orderBy: { number: "desc" }, select: { number: true },
  });
  // Allocate an additional display reference under the school lock. Journal order stays unchanged.
  const prefixes: Record<VoucherKind, string> = {
    PAYMENT: "PV", RECEIPT: "RV", CONTRA: "CV", JOURNAL: "JV",
    PURCHASE: "PUR", SALE: "SAL", DEBIT_NOTE: "PR", CREDIT_NOTE: "SR",
  };
  const year = Number(posting.postingDate.slice(0, 4)) - (Number(posting.postingDate.slice(5, 7)) < 4 ? 1 : 0);
  const prefix = prefixes[posting.kind] + "-" + year + "-";
  const last = await tx.accountingJournal.findFirst({
    where: { schoolId: posting.schoolId, kind: posting.kind, fiscalRef: { startsWith: prefix } },
    orderBy: { number: "desc" }, select: { fiscalRef: true },
  });
  const fiscalRef = prefix + String(Number(last?.fiscalRef?.slice(prefix.length) ?? 0) + 1).padStart(6, "0");
  const journal = await tx.accountingJournal.create({
    data: { ...posting, fiscalRef, number: (previous?.number ?? 0) + 1 },
  });
  await tx.accountingLine.createMany({
    data: lines.map(({ ledgerId, debit, credit }, position) => ({
      ledgerId, debit, credit, schoolId: posting.schoolId, journalId: journal.id, position,
    })),
  });
  return tx.accountingJournal.findUniqueOrThrow({ where: { id: journal.id }, select: journalSelect });
}

/** Caller holds the school's books lock. The candidate posts after other vouchers on its date. */
export async function assertLiquidFunds(
  tx: Prisma.TransactionClient, schoolId: string, ledger: { id: string; name: string },
  postingDate: string, withdrawal: Prisma.Decimal,
) {
  const [shortage] = await tx.$queryRaw<{ date: string; balance: Prisma.Decimal }[]>`
    WITH movements AS (
      SELECT journal.posting_date AS date, journal.number, SUM(line.debit - line.credit) AS change
      FROM accounting_lines line
      JOIN accounting_journals journal ON journal.id = line.journal_id AND journal.school_id = line.school_id
      WHERE line.school_id = ${schoolId} AND line.ledger_id = ${ledger.id}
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
  if (!shortage) return;
  if (shortage.date === postingDate) {
    const available = Prisma.Decimal.max(shortage.balance, 0).toFixed(2);
    throw new AppError(`Insufficient funds in ${ledger.name}. Rs ${available} is available on ${postingDate}.`, 409);
  }
  throw new AppError(`This backdated voucher would leave ${ledger.name} overdrawn on ${shortage.date}. Check the posting date and later vouchers.`, 409);
}
