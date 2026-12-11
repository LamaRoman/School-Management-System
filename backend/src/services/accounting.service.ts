import { Prisma, VoucherKind } from "@prisma/client";
import NepaliDate from "nepali-date-converter";
import { AppError } from "../middleware/errorHandler";

export const journalSelect = {
  id: true,
  kind: true,
  number: true,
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
  const journal = await tx.accountingJournal.create({
    data: { ...posting, number: (previous?.number ?? 0) + 1 },
  });
  await tx.accountingLine.createMany({
    data: lines.map(({ ledgerId, debit, credit }, position) => ({
      ledgerId, debit, credit, schoolId: posting.schoolId, journalId: journal.id, position,
    })),
  });
  return tx.accountingJournal.findUniqueOrThrow({ where: { id: journal.id }, select: journalSelect });
}
