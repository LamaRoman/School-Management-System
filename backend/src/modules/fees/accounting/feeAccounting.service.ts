import * as repository from "./feeAccounting.repository";
import { FeeLedgerRole,LedgerGroup,Prisma } from "@prisma/client";
import { studentCreditMethod, creditLedger } from "../../inventory/studentCredit.service";
import { createJournal } from "../../accounting/accounting.service";

const accounts = {
  CASH: { code: "1000", name: "Cash", group: LedgerGroup.CASH_IN_HAND },
  BANK: { code: "1100", name: "Bank", group: LedgerGroup.BANK_ACCOUNTS },
  DEPOSITS_IN_TRANSIT: { code: "FEE-IN-TRANSIT", name: "Fee Deposits in Transit", group: LedgerGroup.CURRENT_ASSETS },
  RECEIPTS_CLEARING: { code: "FEE-CLEARING", name: "School Fee Receipts Clearing", group: LedgerGroup.CURRENT_LIABILITIES },
};

async function feeLedger(tx: Prisma.TransactionClient, schoolId: string, feeRole: FeeLedgerRole) {
  const tagged = await repository.findTaggedLedger(tx, schoolId, feeRole);
  if (tagged) return tagged.id;

  const preferred = accounts[feeRole];
  // Adopt the standard Cash/Bank ledgers only when their code, group, and name agree.
  const existing = await repository.findLedgerByCode(tx, schoolId, preferred.code);
  if (existing && existing.name === preferred.name && existing.group === preferred.group && !existing.inventoryRole && !existing.feeRole) {
    await repository.tagLedger(tx, existing.id, feeRole);
    return existing.id;
  }
  let code = preferred.code;
  if (existing) {
    const taken = new Set((await repository.listAlternateCodes(tx, schoolId, preferred.code)).map(entry => entry.code));
    let suffix = 2;
    while (taken.has(`${preferred.code}-${suffix}`)) suffix++;
    code = `${preferred.code}-${suffix}`;
  }
  const ledger = await repository.createFeeLedger(tx, { ...preferred, schoolId, code, feeRole });
  return ledger.id;
}

function collectionLedger(method: string | null): FeeLedgerRole {
  const code = method?.trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (!code || code === "cash") return FeeLedgerRole.CASH;
  if (code === "bank" || code === "bank_transfer" || code === "transfer") return FeeLedgerRole.BANK;
  return FeeLedgerRole.DEPOSITS_IN_TRANSIT;
}

interface FeePosting {
  schoolId: string;
  createdById: string;
  receiptNumber: string;
  paymentDate: string;
  paymentMethod: string | null;
  requestKey: string;
  requestHash: string;
  amount: Prisma.Decimal;
}

/** The caller holds the school lock and posts the fee and accounting records together. */
export async function postFeeReceipt(tx: Prisma.TransactionClient, fee: FeePosting) {
  const usesCredit = fee.paymentMethod === studentCreditMethod;
  const debitLedger = usesCredit ? await creditLedger(tx,fee.schoolId) : await feeLedger(tx, fee.schoolId, collectionLedger(fee.paymentMethod));
  const clearingLedger = await feeLedger(tx, fee.schoolId, FeeLedgerRole.RECEIPTS_CLEARING);
  const zero = new Prisma.Decimal(0);
  return createJournal(tx, {
    schoolId: fee.schoolId, kind: usesCredit ? "JOURNAL" : "RECEIPT", postingDate: fee.paymentDate,
    narration: `${usesCredit ? "Student credit applied" : "School fees"} · ${fee.receiptNumber}`, feeReceiptNumber: fee.receiptNumber,
    createdById: fee.createdById, requestKey: fee.requestKey, requestHash: fee.requestHash,
    lines: [
      { ledgerId: debitLedger, debit: fee.amount, credit: zero },
      { ledgerId: clearingLedger, debit: zero, credit: fee.amount },
    ],
  });
}
