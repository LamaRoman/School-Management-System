import { journalSelect } from "./accountingPosting.repository";
import { feeReceiptPartiesSelect } from "../fees/payments/feeReceiptSnapshot.service";
import { Prisma, VoucherKind } from "@prisma/client";
import prisma from "../../utils/prisma";

const bankMatchSelect = {
  id: true, statementReference: true, statementDate: true, amount: true,
  bankLedger: { select: { code: true, name: true } },
  journal: { select: { feeReceiptNumber: true, postingDate: true } },
} satisfies Prisma.BankReconciliationMatchSelect;

export function inTransaction<T>(run: (tx: Prisma.TransactionClient) => Promise<T>, options?: { timeout?: number; maxWait?: number; isolationLevel?: Prisma.TransactionIsolationLevel }) {
  return prisma.$transaction(run, options);
}

export function listLedgers(tx: Prisma.TransactionClient, schoolId: string) {
  return tx.accountingLedger.findMany({ where: { schoolId }, orderBy: { code: "asc" } });
}

export function sumLedgerPostings(tx: Prisma.TransactionClient, schoolId: string, asOf: string | undefined) {
  return tx.accountingLine.groupBy({
    by: ["ledgerId"],
    where: { schoolId, ...(asOf ? { journal: { postingDate: { lte: asOf } } } : {}) },
    _sum: { debit: true, credit: true },
  });
}

export function createStarterLedgers(tx: Prisma.TransactionClient, data: Prisma.AccountingLedgerCreateManyInput[]) {
  return tx.accountingLedger.createMany({
    data: data,
    skipDuplicates: true,
  });
}

export function createLedger(tx: Prisma.TransactionClient, data: Prisma.AccountingLedgerUncheckedCreateInput) {
  return tx.accountingLedger.create({
    data: data,
    select: { id: true, code: true, name: true, group: true },
  });
}

export function findLedgerForEdit(tx: Prisma.TransactionClient, schoolId: string, id: string) {
  return tx.accountingLedger.findFirst({ where: { schoolId, id: id } });
}

export function findLedgerPosting(tx: Prisma.TransactionClient, schoolId: string, ledgerId: string) {
  return tx.accountingLine.findFirst({ where: { schoolId, ledgerId: ledgerId }, select: { id: true } });
}

export function findLedgerByCode(tx: Prisma.TransactionClient, schoolId: string, code: string) {
  return tx.accountingLedger.findUnique({
    where: { schoolId_code: { schoolId, code: code } }, select: { id: true },
  });
}

export function preserveStockPartyNames(tx: Prisma.TransactionClient, schoolId: string, ledgerId: string, previousName: string) {
  return tx.stockDocument.updateMany({
    where: { schoolId, partyLedgerId: ledgerId, partyName: null }, data: { partyName: previousName },
  });
}

export function updateLedger(tx: Prisma.TransactionClient, id: string, input: Prisma.AccountingLedgerUncheckedUpdateInput) {
  return tx.accountingLedger.update({
    where: { id: id }, data: input, select: { id: true, code: true, name: true, group: true },
  });
}

export function recordLedgerAudit(tx: Prisma.TransactionClient, data: Prisma.AuditLogUncheckedCreateInput) {
  return tx.auditLog.create({
    data: data,
  });
}

export function listJournals(schoolId: string, before: number | undefined, limit: number) {
  return prisma.accountingJournal.findMany({
    where: { schoolId, ...(before ? { number: { lt: before } } : {}) },
    orderBy: { number: "desc" },
    take: limit + 1,
    select: journalSelect,
  });
}

export function listJournalReceipts(schoolId: string, receiptNumbers: string[], db: Prisma.TransactionClient = prisma) {
  return db.feePayment.findMany({
    where: { receiptNumber: { in: receiptNumbers }, academicYear: { schoolId } },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: { ...feeReceiptPartiesSelect, receiptNumber: true, paymentDate: true, paidMonth: true, academicYear: { select: { yearBS: true } } },
  });
}

const bookSelect = {
  ...journalSelect,
  stockDocuments: {
    take: 1,
    select: {
      total: true, partyName: true,
      partyLedger: { select: { name: true } },
      lines: {
        orderBy: { position: "asc" },
        select: {
          quantity: true, unitPrice: true, amount: true, vatAmount: true, itemName: true,
          item: { select: { name: true, unit: true } },
        },
      },
    },
  },
} satisfies Prisma.AccountingJournalSelect;

export function listDayBookVouchers(schoolId: string, date: string) {
  return prisma.accountingJournal.findMany({
    where: { schoolId, postingDate: date },
    orderBy: { number: "asc" },
    select: bookSelect,
  });
}

type DayBookFilter = { from: string; to: string; kind?: VoucherKind; search?: string; beforeDate?: string; beforeNumber?: number };
const legacyPrefixes: Record<string,VoucherKind> = {PV:"PAYMENT",RV:"RECEIPT",CV:"CONTRA",JV:"JOURNAL",PI:"PURCHASE",SI:"SALE",DN:"DEBIT_NOTE",CN:"CREDIT_NOTE"};
function bookWhere(schoolId: string, {from,to,kind,search}:DayBookFilter):Prisma.AccountingJournalWhereInput {
  const where:Prisma.AccountingJournalWhereInput={schoolId,postingDate:{gte:from,lte:to},kind};
  if (search) {
    const contains={contains:search,mode:"insensitive" as const};
    const choices:Prisma.AccountingJournalWhereInput[]=[
      {fiscalRef:contains},{feeReceiptNumber:contains},{narration:contains},
      {lines:{some:{schoolId,ledger:{schoolId,name:contains}}}},
      {stockDocuments:{some:{schoolId,OR:[{partyName:contains},{partyLedger:{schoolId,name:contains}},{externalRef:contains}]}}},
    ];
    // Existing journals without fiscal references use the displayed prefix and sequence.
    const legacy=/^([a-z]{2})-(\d+)$/i.exec(search);
    if(legacy&&legacyPrefixes[legacy[1].toUpperCase()]&&Number(legacy[2])<=2_147_483_647)
      choices.push({fiscalRef:null,feeReceiptNumber:null,kind:legacyPrefixes[legacy[1].toUpperCase()],number:Number(legacy[2])});
    if(/^\d+$/.test(search)&&Number(search)<=2_147_483_647)choices.push({number:Number(search)});
    where.OR=choices;
  }
  return where;
}
export function listDayBookRegister(schoolId:string,filter:DayBookFilter,limit:number,db:Prisma.TransactionClient=prisma) {
  const where=bookWhere(schoolId,filter);
  const cursor:Prisma.AccountingJournalWhereInput|undefined=filter.beforeDate&&filter.beforeNumber?{
    OR:[{postingDate:{lt:filter.beforeDate}},{postingDate:filter.beforeDate,number:{lt:filter.beforeNumber}}],
  }:undefined;
  return db.accountingJournal.findMany({
    where:cursor?{AND:[where,cursor]}:where,
    orderBy:[{postingDate:"desc"},{number:"desc"}],take:limit+1,select:bookSelect,
  });
}
export function sumDayBookTrade(schoolId:string,filter:DayBookFilter,db:Prisma.TransactionClient=prisma) {
  return db.stockDocument.groupBy({by:["kind"],where:{schoolId,journal:bookWhere(schoolId,filter)},_sum:{total:true}});
}

export function findClearingLedger(tx: Prisma.TransactionClient, schoolId: string) {
  return tx.accountingLedger.findUnique({
    where: { schoolId_feeRole: { schoolId, feeRole: "RECEIPTS_CLEARING" } }, select: { id: true },
  });
}

export function findStatementLedger(tx: Prisma.TransactionClient, schoolId: string, ledgerId: string) {
  return tx.accountingLedger.findFirst({
    where: { id: ledgerId, schoolId }, select: { id: true, code: true, name: true },
  });
}

export function sumOpeningBalance(tx: Prisma.TransactionClient, schoolId: string, ledgerId: string, date: string) {
  return tx.accountingLine.aggregate({
    where: { schoolId, ledgerId, journal: { postingDate: { lt: date } } },
    _sum: { debit: true, credit: true },
  });
}

export function listStatementLines(tx: Prisma.TransactionClient, schoolId: string, ledgerId: string, date: string) {
  return tx.accountingLine.findMany({
    where: { schoolId, ledgerId, journal: { postingDate: date } },
    orderBy: [{ journal: { number: "asc" } }, { position: "asc" }],
    select: {
      debit: true, credit: true,
      journal: { select: { id: true, kind: true, number: true, fiscalRef: true, feeReceiptNumber: true, narration: true } },
    },
  });
}

export function listBankMatches(schoolId: string) {
  return prisma.bankReconciliationMatch.findMany({
    where: { schoolId },
    orderBy: [{ matchedAt: "desc" }, { id: "desc" }],
    take: 30,
    select: bankMatchSelect,
  });
}

export function listCorrectedReceipts(schoolId: string, receiptNumbers: string[]) {
  return prisma.feePayment.findMany({
    where: { academicYear: { schoolId }, receiptNumber: { in: receiptNumbers }, deletedAt: { not: null } },
    distinct: ["receiptNumber"],
    select: { receiptNumber: true },
  });
}

export function findBankReceipt(tx: Prisma.TransactionClient, schoolId: string, feeReceiptNumber: string) {
  return tx.accountingJournal.findUnique({
    where: { schoolId_feeReceiptNumber: { schoolId, feeReceiptNumber } },
    select: {
      id: true, kind: true,
      lines: {
        where: { debit: { gt: 0 }, ledger: { group: "BANK_ACCOUNTS", feeRole: "BANK" } },
        select: { ledgerId: true, debit: true },
      },
    },
  });
}

export function findExistingMatch(tx: Prisma.TransactionClient, schoolId: string, journalId: string) {
  return tx.bankReconciliationMatch.findUnique({
    where: { schoolId_journalId: { schoolId, journalId: journalId } }, select: bankMatchSelect,
  });
}

export function findReceiptCorrection(tx: Prisma.TransactionClient, schoolId: string, feeReceiptNumber: string) {
  return tx.feePayment.findFirst({
    where: { academicYear: { schoolId }, receiptNumber: feeReceiptNumber, deletedAt: { not: null } },
    select: { id: true },
  });
}

export function findUsedReference(tx: Prisma.TransactionClient, schoolId: string, bankLedgerId: string, statementReference: string) {
  return tx.bankReconciliationMatch.findUnique({
    where: { schoolId_bankLedgerId_statementReference: { schoolId, bankLedgerId: bankLedgerId, statementReference } },
    select: { id: true },
  });
}

export function createBankMatch(tx: Prisma.TransactionClient, data: Prisma.BankReconciliationMatchUncheckedCreateInput) {
  return tx.bankReconciliationMatch.create({
    data: data,
    select: bankMatchSelect,
  });
}

export function findPostedJournal(tx: Prisma.TransactionClient, schoolId: string, requestKey: string) {
  return tx.accountingJournal.findUnique({
    where: { schoolId_requestKey: { schoolId, requestKey: requestKey } },
    select: { ...journalSelect, requestHash: true },
  });
}

export function listPostingLedgers(tx: Prisma.TransactionClient, schoolId: string, ledgerIds: string[]) {
  return tx.accountingLedger.findMany({
    where: { schoolId, id: { in: ledgerIds } },
    select: { id: true, name: true, group: true, inventoryRole: true },
  });
}
