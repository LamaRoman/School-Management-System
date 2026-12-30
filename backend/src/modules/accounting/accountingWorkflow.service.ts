import { createHash } from "node:crypto";
import { LedgerGroup,Prisma } from "@prisma/client";
import { BusinessRuleError } from "../../errors/BusinessRuleError";
import { NotFoundError } from "../../errors/NotFoundError";
import { ConflictError } from "../../errors/ConflictError";
import { assertLiquidFunds,assertPostingDate,createJournal,lockBooks } from "./accounting.service";
import { feeReceiptParties } from "../fees/payments/feeReceiptSnapshot.service";
import { feeReceiptTiming,todayInNepalBS } from "../fees/payments/feeReceiptDate.service";
import { financialStatements as buildFinancialStatements } from "./financialReports/financialStatements.service";
import { autoRecognitionConfig } from "../fees/accounting/autoFeeRecognition.config";
import { previewFeeRecognition,recognizeFeeMonth } from "../fees/accounting/feeRecognition.service";
import { groupByKey } from "../fees/billing/feeObligations.service";
import { feeClearingDetails } from "../fees/accounting/feeClearing.service";
import { billBalances,billPartyActivity } from "./bills/bills.service";
import { cashFlowStatement } from "./financialReports/cashFlow.service";
import type { AuthPayload } from "../auth/auth";
import type { z } from "zod";
import * as validation from "./accounting.validation";
import * as repository from "./accounting.repository";

const starterLedgers = [
  { code: "1000", name: "Cash", group: LedgerGroup.CASH_IN_HAND },
  { code: "1010", name: "Petty Cash", group: LedgerGroup.CASH_IN_HAND },
  { code: "1100", name: "Bank", group: LedgerGroup.BANK_ACCOUNTS },
  { code: "3000", name: "Opening Balance Equity", group: LedgerGroup.CAPITAL_ACCOUNT },
  { code: "6100", name: "Internet Expense", group: LedgerGroup.INDIRECT_EXPENSES },
  { code: "6150", name: "Printing & Stationery", group: LedgerGroup.INDIRECT_EXPENSES },
];

function canEditLedger(ledger: {
  code: string; name: string; group: LedgerGroup;
  feeRole: string | null; inventoryRole: string | null; feeIncomeCategoryId: string | null;
}) {
  if (ledger.feeRole || ledger.inventoryRole || ledger.feeIncomeCategoryId) return false;
  // These starter ledgers are identified by code and name in automatic posting or reporting.
  return !starterLedgers.some(starter =>
    ["1000", "1100", "3000"].includes(starter.code) && starter.code === ledger.code && starter.name === ledger.name && starter.group === ledger.group);
}

const incomeAndExpenseGroups: ReadonlySet<LedgerGroup> = new Set([
  "DIRECT_INCOME", "INDIRECT_INCOME", "DIRECT_EXPENSES", "INDIRECT_EXPENSES",
]);

function canReclassifyPostedLedger(from: LedgerGroup, to: LedgerGroup) {
  const assetGroups: LedgerGroup[] = ["CURRENT_ASSETS", "SUNDRY_DEBTORS"];
  const liabilityGroups: LedgerGroup[] = ["CURRENT_LIABILITIES", "SUNDRY_CREDITORS"];
  return (incomeAndExpenseGroups.has(from) && incomeAndExpenseGroups.has(to))
    || (assetGroups.includes(from) && assetGroups.includes(to))
    || (liabilityGroups.includes(from) && liabilityGroups.includes(to));
}

const isStockManaged = (ledger: { inventoryRole: string | null }) =>
  ledger.inventoryRole !== null && ledger.inventoryRole !== "INPUT_VAT" && ledger.inventoryRole !== "OUTPUT_VAT";
const liquidGroups: ReadonlySet<LedgerGroup> = new Set([LedgerGroup.CASH_IN_HAND, LedgerGroup.BANK_ACCOUNTS]);

function statementRange({ from, to }: z.infer<typeof validation.statementRangeSchema>) {
  assertPostingDate(from);
  assertPostingDate(to);
  if (from > to) throw new BusinessRuleError("The start date must be on or before the end date.");
  return { from, to };
}

export async function previewRecognition(schoolId: string, query: z.infer<typeof validation.feeRecognitionPeriod>) {
  const { academicYearId, month } = query;

  const { data } = await repository.inTransaction(tx => previewFeeRecognition(tx, { schoolId, academicYearId, month }),
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
  const automatic=autoRecognitionConfig();
  return {...data,automaticEnabled:automatic.enabled,automaticFrom:automatic.from};
}

export async function postRecognition(schoolId: string, actor: AuthPayload, body: z.infer<typeof validation.postRecognitionSchema>) {
  const { academicYearId, month, fingerprint } = body;

  const result = await repository.inTransaction(async tx => {
    await lockBooks(tx, schoolId);
    return recognizeFeeMonth(tx, { schoolId, academicYearId, month }, fingerprint, actor.userId);
  }, { timeout: 15000 });
  return result;
}

export async function listLedgers(schoolId: string, query: z.infer<typeof validation.listLedgersSchema>) {
  const { asOf } = query;
  if (asOf) assertPostingDate(asOf);
  const [ledgers, totals] = await repository.inTransaction(tx => Promise.all([
    repository.listLedgers(tx, schoolId),
    repository.sumLedgerPostings(tx, schoolId, asOf),
  ]), { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
  const totalsByLedger = new Map(totals.map(row => [row.ledgerId, row._sum]));
  return ledgers.map(ledger => {
    const { id, code, name, group, inventoryRole, feeRole } = ledger;
    const total = totalsByLedger.get(id);
    const debit = total?.debit ?? new Prisma.Decimal(0);
    const credit = total?.credit ?? new Prisma.Decimal(0);
    return {
      id, code, name, group, feeRole, managedByStock: isStockManaged({ inventoryRole }),
      canEdit: canEditLedger(ledger), hasPostings: Boolean(total),
      debit: debit.toFixed(2), credit: credit.toFixed(2), balance: debit.minus(credit).toFixed(2),
    };
  });
}

export async function createStarterLedgers(schoolId: string) {
  const result = await repository.inTransaction(async tx => {
    await lockBooks(tx, schoolId);
    return repository.createStarterLedgers(tx, starterLedgers.map(ledger => ({ ...ledger, schoolId })));
  });
  return { created: result.count };
}

export async function createLedger(schoolId: string, body: z.infer<typeof validation.ledgerInput>) {
  const { code, name, group } = body;

  const ledger = await repository.inTransaction(async tx => {
    await lockBooks(tx, schoolId);
    return repository.createLedger(tx, { code, name, group, schoolId });
  });
  return ledger;
}

export async function updateLedger(schoolId: string, ipAddress: string | undefined, actor: AuthPayload, params: { id: string }, body: z.infer<typeof validation.updateLedgerSchema>) {
  const { confirmReclassification, ...input } = body;

  const ledger = await repository.inTransaction(async tx => {
    await lockBooks(tx, schoolId);
    const current = await repository.findLedgerForEdit(tx, schoolId, params.id);
    if (!current) throw new NotFoundError("Ledger not found");
    if (!canEditLedger(current)) throw new ConflictError("This ledger is managed by automatic posting or reporting.");
    if (input.group !== current.group) {
      const used = await repository.findLedgerPosting(tx, schoolId, current.id);
      if (used && !canReclassifyPostedLedger(current.group, input.group)) {
        throw new ConflictError("This group change would alter the accounting classification of posted vouchers.");
      }
      if (used && !confirmReclassification) {
        throw new ConflictError("Refresh the chart and confirm the change to past reports before changing this group.");
      }
    }
    if (input.code !== current.code) {
      const duplicate = await repository.findLedgerByCode(tx, schoolId, input.code);
      if (duplicate) throw new ConflictError("A ledger already uses this code.");
    }
    const before = { code: current.code, name: current.name, group: current.group };
    if (input.code === before.code && input.name === before.name && input.group === before.group) {
      return { id: current.id, ...before };
    }
    if (input.name !== current.name) {
      await repository.preserveStockPartyNames(tx, schoolId, current.id, current.name);
    }
    const updated = await repository.updateLedger(tx, current.id, input);
    await repository.recordLedgerAudit(tx, {
        userId: actor.userId, action: "ACCOUNTING_LEDGER_UPDATED", entity: "AccountingLedger", entityId: current.id,
        detail: { before, after: input }, ipAddress: ipAddress ?? null,
      });
    return updated;
  });
  return ledger;
}

async function withReceiptDetails<T extends {feeReceiptNumber:string|null}>(schoolId:string,page:T[],tx?:Prisma.TransactionClient) {
  const receiptNumbers = page.flatMap(journal => journal.feeReceiptNumber ?? []);
  const payments = receiptNumbers.length ? await repository.listJournalReceipts(schoolId, receiptNumbers,tx) : [];
  const byReceipt = groupByKey(payments, payment => payment.receiptNumber);
  return page.map(journal => {
    const items = byReceipt.get(journal.feeReceiptNumber) ?? [];
    return {
      ...journal,
      feeTiming: journal.feeReceiptNumber ? feeReceiptTiming(items).feeTiming : null,
      receiptParties: items.length ? feeReceiptParties(items[0]) : null,
    };
  });
}
export async function listJournals(schoolId: string, query: z.infer<typeof validation.listJournalsSchema>) {
  const limit = 30;
  const journals = await repository.listJournals(schoolId, query.before, limit);
  const page = journals.slice(0, limit);
  const rows = await withReceiptDetails(schoolId,page);
  return { journals: rows, nextBefore: journals.length > limit ? page[limit - 1].number : null };
}

export async function dayBookRegister(schoolId:string,query:z.infer<typeof validation.dayBookRegisterSchema>) {
  const range=statementRange(query);
  const filters={...query,...range};
  if(query.beforeDate) {
    assertPostingDate(query.beforeDate);
    if(query.beforeDate<query.from||query.beforeDate>query.to)throw new BusinessRuleError("Page cursor is outside the selected dates.");
  }
  return repository.inTransaction(async tx=>{
  const limit=30,zero=new Prisma.Decimal(0);
  const [entries,trade]=await Promise.all([repository.listDayBookRegister(schoolId,filters,limit,tx),repository.sumDayBookTrade(schoolId,filters,tx)]);
  const page=entries.slice(0,limit);
  const rows=await withReceiptDetails(schoolId,page.map(({stockDocuments,...journal})=>{
    const document=stockDocuments[0];
    return {...journal,amount:(document?.total??journal.lines.reduce((total,line)=>total.plus(line.debit),zero)).toFixed(2),
      party:document?.partyName??document?.partyLedger.name??null,
      items:document?.lines.map(({itemName,item,...line})=>({...line,item:{...item,name:itemName??item.name}}))??[]};
  }),tx);
  const amounts={PURCHASE:zero,SALE:zero,DEBIT_NOTE:zero,CREDIT_NOTE:zero};
  for(const row of trade)amounts[row.kind]=row._sum.total??zero;
  const last=page.at(-1);
  return {vouchers:rows,next:entries.length>limit&&last?{beforeDate:last.postingDate,beforeNumber:last.number}:null,totals:{
    purchases:amounts.PURCHASE.toFixed(2),purchaseReturns:amounts.DEBIT_NOTE.toFixed(2),netPurchases:amounts.PURCHASE.minus(amounts.DEBIT_NOTE).toFixed(2),
    sales:amounts.SALE.toFixed(2),salesReturns:amounts.CREDIT_NOTE.toFixed(2),netSales:amounts.SALE.minus(amounts.CREDIT_NOTE).toFixed(2),
  }};
  },{isolationLevel:Prisma.TransactionIsolationLevel.RepeatableRead});
}

export async function dayBook(schoolId: string, query: z.infer<typeof validation.dayBookSchema>) {
  const { date } = query;
  assertPostingDate(date);

  const vouchers = await repository.listDayBookVouchers(schoolId, date);
  const zero = new Prisma.Decimal(0);
  const totals = { PURCHASE: zero, SALE: zero, DEBIT_NOTE: zero, CREDIT_NOTE: zero };
  const rows = vouchers.map(({ stockDocuments, ...journal }) => {
    const document = stockDocuments[0];
    if (document && journal.kind in totals) {
      const key = journal.kind as keyof typeof totals;
      totals[key] = totals[key].plus(document.total);
    }
    return {
      ...journal,
      amount: document?.total ?? journal.lines.reduce((total, line) => total.plus(line.debit), zero),
      party: document?.partyName ?? document?.partyLedger.name ?? null,
      items: document?.lines.map(({ itemName, item, ...line }) => ({ ...line, item: { ...item, name: itemName ?? item.name } })) ?? [],
    };
  });
  return {
      date,
      totals: {
        purchases: totals.PURCHASE.toFixed(2), purchaseReturns: totals.DEBIT_NOTE.toFixed(2),
        netPurchases: totals.PURCHASE.minus(totals.DEBIT_NOTE).toFixed(2),
        sales: totals.SALE.toFixed(2), salesReturns: totals.CREDIT_NOTE.toFixed(2),
        netSales: totals.SALE.minus(totals.CREDIT_NOTE).toFixed(2),
      },
      vouchers: rows,
    };
}

export async function financialStatements(schoolId: string, query: z.infer<typeof validation.statementRangeSchema>) {
  const { from, to } = statementRange(query);
  return buildFinancialStatements(schoolId, from, to);
}

export async function cashFlow(schoolId: string, query: z.infer<typeof validation.statementRangeSchema>) {
  const { from, to } = statementRange(query);
  return await cashFlowStatement(schoolId, from, to);
}

export async function feeClearing(schoolId: string, query: z.infer<typeof validation.feeClearingSchema>) {
  const { date, page } = query;
  assertPostingDate(date);

  const data = await repository.inTransaction(async tx => {
    const ledger = await repository.findClearingLedger(tx, schoolId);
    if (!ledger) return { total: "0.00", otherEntries: "0.00", pages: 0, rows: [] };
    return feeClearingDetails(tx, schoolId, ledger.id, date, page);
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
  return data;
}

export async function bills(schoolId: string, query: z.infer<typeof validation.billsSchema>) {
  const { asOf } = query;
  assertPostingDate(asOf);
  const data = await repository.inTransaction(tx => billBalances(tx, schoolId, asOf),
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
  return data;
}

export async function billActivity(schoolId: string, query: z.infer<typeof validation.billActivitySchema>) {
  const { asOf, ledgerId, side, before } = query;
  assertPostingDate(asOf);
  const data = await repository.inTransaction(tx => billPartyActivity(tx, schoolId, ledgerId, side, asOf, before),
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
  return data;
}

export async function ledgerStatement(schoolId: string, query: z.infer<typeof validation.ledgerStatementSchema>) {
  const { date, ledgerId } = query;
  assertPostingDate(date);

  const data = await repository.inTransaction(async tx => {
    const ledger = await repository.findStatementLedger(tx, schoolId, ledgerId);
    if (!ledger) throw new NotFoundError("Choose a ledger from this school’s chart of accounts.");

    const [opening, lines] = await Promise.all([
      repository.sumOpeningBalance(tx, schoolId, ledgerId, date),
      repository.listStatementLines(tx, schoolId, ledgerId, date),
    ]);
    const zero = new Prisma.Decimal(0);
    const openingBalance = (opening._sum.debit ?? zero).minus(opening._sum.credit ?? zero);
    const byVoucher = new Map<string, typeof lines[number]>();
    for (const line of lines) {
      const row = byVoucher.get(line.journal.id);
      if (row) {
        row.debit = row.debit.plus(line.debit);
        row.credit = row.credit.plus(line.credit);
      } else byVoucher.set(line.journal.id, { ...line });
    }

    let balance = openingBalance;
    let debit = zero;
    let credit = zero;
    const entries = [...byVoucher.values()].map(row => {
      debit = debit.plus(row.debit);
      credit = credit.plus(row.credit);
      balance = balance.plus(row.debit).minus(row.credit);
      return {
        ...row.journal, debit: row.debit.toFixed(2), credit: row.credit.toFixed(2), balance: balance.toFixed(2),
      };
    });
    return {
      date, ledger, openingBalance: openingBalance.toFixed(2), closingBalance: balance.toFixed(2),
      debit: debit.toFixed(2), credit: credit.toFixed(2), entries,
    };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
  return data;
}

export async function listBankMatches(schoolId: string) {
  const matches = await repository.listBankMatches(schoolId);
  const receiptNumbers = matches.flatMap(({ journal }) => journal.feeReceiptNumber ?? []);
  const corrections = receiptNumbers.length ? await repository.listCorrectedReceipts(schoolId, receiptNumbers) : [];
  const correctedReceipts = new Set(corrections.map(payment => payment.receiptNumber));
  return matches.map(match => ({ ...match, receiptCorrected: correctedReceipts.has(match.journal.feeReceiptNumber) }));
}

export async function matchBankReceipt(schoolId: string, actor: AuthPayload, body: z.infer<typeof validation.matchBankReceiptSchema>) {
  const { statementReference, statementDate, feeReceiptNumber, amount } = body;
  assertPostingDate(statementDate);
  if (statementDate > todayInNepalBS()) throw new BusinessRuleError("Choose a statement date up to today.");

  const result = await repository.inTransaction(async tx => {
    // Use the same school lock as fee posting and corrections. A match only records the link.
    await lockBooks(tx, schoolId);
    const journal = await repository.findBankReceipt(tx, schoolId, feeReceiptNumber);
    if (!journal) throw new NotFoundError("No posted fee voucher was found for that receipt.");
    if (journal.kind !== "RECEIPT" || journal.lines.length !== 1) {
      throw new ConflictError("Choose a fee receipt posted to Bank.");
    }
    const [bankLine] = journal.lines;
    const existing = await repository.findExistingMatch(tx, schoolId, journal.id);
    if (existing) {
      if (existing.statementDate === statementDate && existing.statementReference === statementReference && existing.amount.eq(amount)) {
        return { match: existing, created: false };
      }
      throw new ConflictError("This fee receipt is already matched to a statement entry.");
    }
    if (!bankLine.debit.eq(amount)) {
      throw new ConflictError(`The statement amount must match the receipt's bank deposit of Rs ${bankLine.debit.toFixed(2)}.`);
    }
    const wasCorrected = await repository.findReceiptCorrection(tx, schoolId, feeReceiptNumber);
    if (wasCorrected) throw new ConflictError("This receipt has a correction and cannot be matched as a full deposit.");

    const usedReference = await repository.findUsedReference(tx, schoolId, bankLine.ledgerId, statementReference);
    if (usedReference) throw new ConflictError("This bank statement reference is already matched.");

    const match = await repository.createBankMatch(tx, { schoolId, journalId: journal.id, bankLedgerId: bankLine.ledgerId, statementDate, statementReference, amount, matchedById: actor.userId });
    return { match, created: true };
  });
  return result;
}

export async function postJournal(schoolId: string, actor: AuthPayload, body: z.infer<typeof validation.posting>) {
  const input = body;

  assertPostingDate(input.postingDate);

  const zero = new Prisma.Decimal(0);
  const lines = input.kind === "JOURNAL" ? input.lines : [
    { ledgerId: input.toLedgerId, debit: input.amount, credit: zero },
    { ledgerId: input.fromLedgerId, debit: zero, credit: input.amount },
  ];
  const ledgerIds = [...new Set(lines.map(line => line.ledgerId))];
  if (ledgerIds.length < 2) throw new BusinessRuleError("Choose at least two different ledgers.");
  if (lines.some(line => line.debit.greaterThan(0) === line.credit.greaterThan(0))) {
    throw new BusinessRuleError("Each journal line needs either a positive debit or a positive credit.");
  }
  const debit = lines.reduce((sum, line) => sum.plus(line.debit), zero);
  const credit = lines.reduce((sum, line) => sum.plus(line.credit), zero);
  if (!debit.equals(credit)) throw new BusinessRuleError("Total debit and total credit must match.");

  const requestHash = createHash("sha256").update(JSON.stringify({
    kind: input.kind, date: input.postingDate, narration: input.narration, lines,
  })).digest("hex");
  const result = await repository.inTransaction(async tx => {
    // Serialize voucher numbering and retries for this school.
    await lockBooks(tx, schoolId);
    const prior = await repository.findPostedJournal(tx, schoolId, input.requestKey);
    if (prior) {
      const { requestHash: priorHash, ...journal } = prior;
      if (priorHash !== requestHash) throw new ConflictError("This posting request was already used for another voucher.");
      return { journal, created: false };
    }

    const ledgers = await repository.listPostingLedgers(tx, schoolId, ledgerIds);
    if (ledgers.length !== ledgerIds.length) throw new BusinessRuleError("Choose ledgers from this school’s chart of accounts.");
    if (ledgers.some(isStockManaged)) throw new BusinessRuleError("Post to inventory system ledgers through Purchases, Sales, or their returns.");
    if (input.kind !== "JOURNAL") {
      const groups = new Map(ledgers.map(ledger => [ledger.id, ledger.group]));
      const fromLiquid = liquidGroups.has(groups.get(input.fromLedgerId)!);
      const toLiquid = liquidGroups.has(groups.get(input.toLedgerId)!);
      if (input.kind === "RECEIPT") {
        if (!toLiquid) throw new BusinessRuleError("Receive the payment into a cash or bank ledger.");
        if (fromLiquid) throw new BusinessRuleError("Use a contra voucher for transfers between cash and bank ledgers.");
      } else {
        if (!fromLiquid) throw new BusinessRuleError("Pay from a cash or bank ledger.");
        if (input.kind === "CONTRA" && !toLiquid) throw new BusinessRuleError("Transfers must go to another cash or bank ledger.");
        if (input.kind === "PAYMENT" && toLiquid) throw new BusinessRuleError("Use a contra voucher for transfers between cash and bank ledgers.");
      }
    }

    const movement = new Map<string, Prisma.Decimal>();
    for (const line of lines) {
      movement.set(line.ledgerId, (movement.get(line.ledgerId) ?? zero).plus(line.credit).minus(line.debit));
    }
    for (const ledger of ledgers) {
      const withdrawal = movement.get(ledger.id) ?? zero;
      if (liquidGroups.has(ledger.group) && withdrawal.gt(0)) {
        await assertLiquidFunds(tx, schoolId, ledger, input.postingDate, withdrawal);
      }
    }

    const journal = await createJournal(tx, {
      schoolId, kind: input.kind, postingDate: input.postingDate, narration: input.narration,
      createdById: actor.userId, requestKey: input.requestKey, requestHash,
      lines: lines.map(({ ledgerId, debit, credit }) => ({ ledgerId, debit, credit })),
    });
    return { journal, created: true };
  });
  return result;
}
