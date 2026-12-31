import { LedgerGroup, Prisma } from "@prisma/client";
import prisma from "../../utils/prisma";
import { journalSelect } from "../accounting/accountingPosting.repository";
import { managedChargeSelect } from "./studentStockCharges.service";

const paymentSelect = {
  number: true, fiscalRef: true, kind: true, postingDate: true,
  lines: { where: { debit: { gt: 0 } }, select: { debit: true } },
} satisfies Prisma.AccountingJournalSelect;

const settlementDocumentSelect = {
  id: true, kind: true, total: true, externalRef: true,
  settlement: { select: paymentSelect },
  subsequentPayments: { select: paymentSelect, orderBy: { number: "asc" } },
  returns: { select: { total: true, journal: { select: { postingDate: true } }, settlement: { select: paymentSelect } } },
  journal: { select: { number: true, fiscalRef: true, postingDate: true, narration: true } },
  partyLedger: { select: { id: true, code: true, name: true, inventoryRole: true } },
} satisfies Prisma.StockDocumentSelect;

export type SettlementDocument = Prisma.StockDocumentGetPayload<{ select: typeof settlementDocumentSelect }>;

const documentSelect = {
  ...settlementDocumentSelect,
  vatAmount: true, partyPan: true, evidenceType: true, documentDate: true, missingRefReason: true, partyName: true,
  original: { select: { id: true, kind: true, journal: { select: { number: true, fiscalRef: true } } } },
  lines: {
    orderBy: { position: "asc" },
    select: {
      id: true, originalLineId: true, quantity: true, unitPrice: true, discount: true, amount: true, cost: true, vatRate: true, vatAmount: true, itemName: true,
      item: { select: { id: true, code: true, name: true, unit: true } },
      studentFeeAssignment: { select: managedChargeSelect },
      returns: { select: { quantity: true } },
    },
  },
} satisfies Prisma.StockDocumentSelect;

const itemSelect = {
  id: true, code: true, name: true, unit: true, quantity: true, stockValue: true, openingDate: true,
  lines: { take: 1, select: { id: true } },
  group: { select: { id: true, name: true } },
  category: { select: { id: true, name: true, group: { select: { id: true, name: true } } } },
} satisfies Prisma.StockItemSelect;

export type CatalogItem = Prisma.StockItemGetPayload<{ select: typeof itemSelect }>;

export type StockDocumentDetails = Prisma.StockDocumentGetPayload<{ select: typeof documentSelect }>;

export function findCategory(tx: Prisma.TransactionClient, schoolId: string, categoryId: string) {
  return tx.stockCategory.findUnique({
    where: { schoolId_id: { schoolId, id: categoryId } }, select: { id: true, groupId: true },
  });
}

export function findGroup(tx: Prisma.TransactionClient, schoolId: string, groupId: string) {
  return tx.stockGroup.findUnique({
    where: { schoolId_id: { schoolId, id: groupId } }, select: { id: true },
  });
}

export function listLedgerRoles(tx: Prisma.TransactionClient, schoolId: string) {
  return tx.accountingLedger.findMany({ where: { schoolId }, select: { id: true, code: true, inventoryRole: true } });
}

export function createSystemLedger(tx: Prisma.TransactionClient, data: Prisma.AccountingLedgerUncheckedCreateInput) {
  return tx.accountingLedger.create({ data });
}

export function findOpeningEquity(tx: Prisma.TransactionClient, schoolId: string, equityName: string) {
  return tx.accountingLedger.findFirst({
    where: { schoolId, name: equityName, group: LedgerGroup.CAPITAL_ACCOUNT },
    orderBy: { code: "asc" }, select: { id: true },
  });
}

export function listEquityCodes(tx: Prisma.TransactionClient, schoolId: string) {
  return tx.accountingLedger.findMany({
    where: { schoolId, code: { startsWith: "3000" } }, select: { code: true },
  });
}

export function createOpeningEquity(tx: Prisma.TransactionClient, data: Prisma.AccountingLedgerUncheckedCreateInput) {
  return tx.accountingLedger.create({
    data, select: { id: true },
  });
}

export function recordOpeningAudit(tx: Prisma.TransactionClient, data: Prisma.AuditLogUncheckedCreateInput) {
  return tx.auditLog.create({
    data,
  });
}

export function saveOpeningStock(tx: Prisma.TransactionClient, itemId: string, data: Prisma.StockItemUncheckedUpdateInput) {
  return tx.stockItem.update({
    where: { id: itemId }, data, select: itemSelect,
  });
}

export function findItemsForPosting(tx: Prisma.TransactionClient, schoolId: string, ids: string[]) {
  return tx.stockItem.findMany({ where: { schoolId, id: { in: ids } } });
}

export function findReturnSource(tx: Prisma.TransactionClient, where: Prisma.StockDocumentWhereInput) {
  return tx.stockDocument.findFirst({
    where,
    select: { id: true, partyLedgerId: true, partyName: true, journal: { select: { postingDate: true } }, partyLedger: { select: { name: true, inventoryRole: true } }, lines: { include: { item: true, studentFeeAssignment: { select: managedChargeSelect }, returns: { select: { quantity: true } } } } },
  });
}

export function listGroups(schoolId: string) {
  return prisma.stockGroup.findMany({
    where: { schoolId }, orderBy: { name: "asc" },
    select: { id: true, name: true, categories: { orderBy: { name: "asc" }, select: { id: true, name: true } } },
  });
}

export function listItems(schoolId: string) {
  return prisma.stockItem.findMany({ where: { schoolId }, orderBy: { code: "asc" }, select: itemSelect });
}

export function createGroup(data: Prisma.StockGroupUncheckedCreateInput) {
  return prisma.stockGroup.create({ data });
}

export function findCategoryGroup(schoolId: string, groupId: string) {
  return prisma.stockGroup.findFirst({ where: { schoolId, id: groupId }, select: { id: true } });
}

export function createCategory(data: Prisma.StockCategoryUncheckedCreateInput) {
  return prisma.stockCategory.create({ data });
}

export function inTransaction<T>(run: (tx: Prisma.TransactionClient) => Promise<T>, options?: { timeout?: number; maxWait?: number; isolationLevel?: Prisma.TransactionIsolationLevel }) {
  return prisma.$transaction(run, options);
}

export function createItem(tx: Prisma.TransactionClient, data: Prisma.StockItemUncheckedCreateInput) {
  return tx.stockItem.create({ data, select: itemSelect });
}

export function findItemForEdit(tx: Prisma.TransactionClient, key: Prisma.StockItemWhereUniqueInput) {
  return tx.stockItem.findUnique({ where: key, select: { id: true, name: true } });
}

export function preserveItemName(tx: Prisma.TransactionClient, schoolId: string, itemId: string, previousName: string) {
  return tx.stockDocumentLine.updateMany({
    where: { schoolId, itemId: itemId, itemName: null }, data: { itemName: previousName },
  });
}

export function recordRenameAudit(tx: Prisma.TransactionClient, data: Prisma.AuditLogUncheckedCreateInput) {
  return tx.auditLog.create({
    data,
  });
}

export function updateItem(tx: Prisma.TransactionClient, key: Prisma.StockItemWhereUniqueInput, data: Prisma.StockItemUncheckedUpdateInput) {
  return tx.stockItem.update({ where: key, data, select: itemSelect });
}

export function findOpeningItem(tx: Prisma.TransactionClient, schoolId: string, id: string) {
  return tx.stockItem.findUnique({
    where: { schoolId_id: { schoolId, id } }, select: itemSelect,
  });
}

export function findPartyByName(tx: Prisma.TransactionClient, where: Prisma.AccountingLedgerWhereInput) {
  return tx.accountingLedger.findFirst({
    where,
    select: { id: true },
  });
}

export function listPartyCodes(tx: Prisma.TransactionClient, schoolId: string, prefix: string) {
  return tx.accountingLedger.findMany({
    where: { schoolId, code: { startsWith: `${prefix}-` } }, select: { code: true },
  });
}

export function createParty(tx: Prisma.TransactionClient, data: Prisma.AccountingLedgerUncheckedCreateInput) {
  return tx.accountingLedger.create({
    data,
    select: { id: true, code: true, name: true, group: true },
  });
}

export function findEvidence(schoolId: string, id: string) {
  return prisma.stockDocument.findFirst({
    where: { schoolId, id },
    select: { evidence: true, evidenceType: true },
  });
}

export function listDocuments(where: Prisma.StockDocumentWhereInput) {
  return prisma.stockDocument.findMany({
    where,
    orderBy: { journal: { number: "desc" } },
    take: 31, select: documentSelect,
  });
}

export function listSettlementDocuments(schoolId: string, partyLedgerId: string, before?: number) {
  return prisma.stockDocument.findMany({
    where: { schoolId, partyLedgerId, partyLedger: { inventoryRole: null }, originalId: null, kind: { in: ["PURCHASE", "SALE"] },
      journal: { fiscalRef: { not: null }, number: before ? { lt: before } : undefined } },
    orderBy: { journal: { number: "desc" } }, take: 31, select: settlementDocumentSelect,
  });
}

export function findPostedDocument(tx: Prisma.TransactionClient, schoolId: string, requestKey: string) {
  return tx.accountingJournal.findUnique({
    where: { schoolId_requestKey: { schoolId, requestKey } },
    select: { requestHash: true, stockDocuments: { select: documentSelect, take: 1 } },
  });
}

export function findInvoiceParty(tx: Prisma.TransactionClient, where: Prisma.AccountingLedgerWhereInput) {
  return tx.accountingLedger.findFirst({
    where,
  });
}

export function findDuplicateDocument(tx: Prisma.TransactionClient, where: Prisma.StockDocumentWhereInput) {
  return tx.stockDocument.findFirst({
    where, select: { id: true },
  });
}

export function findImmediateSettlementAccount(tx: Prisma.TransactionClient, schoolId: string, ledgerId: string) {
  return tx.accountingLedger.findFirst({
    where: { schoolId, id: ledgerId, group: { in: ["CASH_IN_HAND", "BANK_ACCOUNTS"] }, inventoryRole: null },
    select: { id: true, name: true },
  });
}

export function createDocument(tx: Prisma.TransactionClient, data: Prisma.StockDocumentUncheckedCreateInput) {
  return tx.stockDocument.create({
    data,
  });
}

export function setStockBalance(tx: Prisma.TransactionClient, itemId: string, data: Prisma.StockItemUncheckedUpdateInput) {
  return tx.stockItem.update({ where: { id: itemId }, data });
}

export function createDocumentLines(tx: Prisma.TransactionClient, data: Prisma.StockDocumentLineCreateManyInput[]) {
  return tx.stockDocumentLine.createMany({
    data,
  });
}

export function readCreatedDocument(tx: Prisma.TransactionClient, id: string) {
  return tx.stockDocument.findUniqueOrThrow({ where: { id }, select: documentSelect });
}

export function findPostedSettlement(tx: Prisma.TransactionClient, schoolId: string, requestKey: string) {
  return tx.accountingJournal.findUnique({
    where: { schoolId_requestKey: { schoolId, requestKey } }, select: { ...journalSelect, requestHash: true },
  });
}

export function findDocumentForSettlement(tx: Prisma.TransactionClient, schoolId: string, id: string) {
  return tx.stockDocument.findFirst({
    where: { id, schoolId, originalId: null }, select: documentSelect,
  });
}

export function findSettlementAccount(tx: Prisma.TransactionClient, schoolId: string, ledgerId: string) {
  return tx.accountingLedger.findFirst({
    where: { schoolId, id: ledgerId, group: { in: ["CASH_IN_HAND", "BANK_ACCOUNTS"] }, inventoryRole: null },
  });
}
