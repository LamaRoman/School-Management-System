import type { FeeLedgerRole } from "@prisma/client";
import { Prisma } from "@prisma/client";

export function findTaggedLedger(tx: Prisma.TransactionClient, schoolId: string, feeRole: FeeLedgerRole) {
  return tx.accountingLedger.findUnique({
    where: { schoolId_feeRole: { schoolId, feeRole } }, select: { id: true },
  });
}

export function findLedgerByCode(tx: Prisma.TransactionClient, schoolId: string, code: string) {
  return tx.accountingLedger.findUnique({
    where: { schoolId_code: { schoolId, code: code } },
    select: { id: true, name: true, group: true, inventoryRole: true, feeRole: true },
  });
}

export function tagLedger(tx: Prisma.TransactionClient, id: string, feeRole: FeeLedgerRole) {
  return tx.accountingLedger.update({ where: { id: id }, data: { feeRole } });
}

export function listAlternateCodes(tx: Prisma.TransactionClient, schoolId: string, code: string) {
  return tx.accountingLedger.findMany({
    where: { schoolId, code: { startsWith: `${code}-` } }, select: { code: true },
  });
}

export function createFeeLedger(tx: Prisma.TransactionClient, data: Prisma.AccountingLedgerUncheckedCreateInput) {
  return tx.accountingLedger.create({
    data: data, select: { id: true },
  });
}
