import * as repository from "./accountingPosting.repository";
import { Prisma,VoucherKind } from "@prisma/client";
import NepaliDate from "nepali-date-converter";
import { BusinessRuleError } from "../../errors/BusinessRuleError";
import { ConflictError } from "../../errors/ConflictError";

export { journalSelect } from "./accountingPosting.repository";

export function assertPostingDate(postingDate: string) {
  const [year, month, day] = postingDate.split("/").map(Number);
  let validDate = false;
  try {
    validDate = new NepaliDate(year, month - 1, day).format("YYYY/MM/DD") === postingDate;
  } catch {
    // The BS calendar library rejects dates outside its supported range.
  }
  if (!validDate) throw new BusinessRuleError("Choose a valid Bikram Sambat posting date.");

}

export async function lockBooks(tx: Prisma.TransactionClient, schoolId: string) {
  await repository.lockSchool(tx, schoolId);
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
  if (lines.length < 2 || !debit.greaterThan(0) || !debit.equals(credit)) throw new BusinessRuleError("Voucher must balance.");
  const previous = await repository.findLatestVoucher(tx, posting.schoolId);
  // Allocate an additional display reference under the school lock. Journal order stays unchanged.
  const prefixes: Record<VoucherKind, string> = {
    PAYMENT: "PV", RECEIPT: "RV", CONTRA: "CV", JOURNAL: "JV",
    PURCHASE: "PUR", SALE: "SAL", DEBIT_NOTE: "PR", CREDIT_NOTE: "SR",
  };
  const year = Number(posting.postingDate.slice(0, 4)) - (Number(posting.postingDate.slice(5, 7)) < 4 ? 1 : 0);
  const prefix = prefixes[posting.kind] + "-" + year + "-";
  const last = await repository.findLatestFiscalReference(tx, posting.schoolId, posting.kind, prefix);
  const fiscalRef = prefix + String(Number(last?.fiscalRef?.slice(prefix.length) ?? 0) + 1).padStart(6, "0");
  const journal = await repository.createVoucher(tx, { ...posting, fiscalRef, number: (previous?.number ?? 0) + 1 });
  await repository.recordVoucherLines(tx, lines.map(({ ledgerId, debit, credit }, position) => ({
      ledgerId, debit, credit, schoolId: posting.schoolId, journalId: journal.id, position,
    })));
  return repository.findVoucher(tx, journal.id);
}

/** Caller holds the school's books lock. The candidate posts after other vouchers on its date. */
export async function assertLiquidFunds(
  tx: Prisma.TransactionClient, schoolId: string, ledger: { id: string; name: string },
  postingDate: string, withdrawal: Prisma.Decimal,
) {
  const [shortage] = await repository.findLiquidShortage(tx, schoolId, ledger.id, postingDate, withdrawal);
  if (!shortage) return;
  if (shortage.date === postingDate) {
    const available = Prisma.Decimal.max(shortage.balance, 0).toFixed(2);
    throw new ConflictError(`Insufficient funds in ${ledger.name}. Rs ${available} is available on ${postingDate}.`);
  }
  throw new ConflictError(`This backdated voucher would leave ${ledger.name} overdrawn on ${shortage.date}. Check the posting date and later vouchers.`);
}
