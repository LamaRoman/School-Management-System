import { createHash } from "node:crypto";
import { LedgerGroup, Prisma } from "@prisma/client";
import { Router } from "express";
import { z } from "zod";
import { authenticate, authorize, getSchoolId } from "../middleware/auth";
import { AppError } from "../middleware/errorHandler";
import prisma from "../utils/prisma";
import { assertLiquidFunds, assertPostingDate, createJournal, journalSelect, lockBooks } from "../services/accounting.service";
import { feeReceiptParties, feeReceiptPartiesSelect } from "../services/feeReceiptSnapshot.service";
import { feeReceiptTiming, todayInNepalBS } from "../services/feeReceiptDate.service";
import { financialStatements } from "../services/financialStatements.service";
import { previewFeeRecognition, recognizeFeeMonth } from "../services/feeRecognition.service";
import { groupByKey, nepaliMonths } from "../services/feeObligations.service";
import { feeClearingDetails } from "../services/feeClearing.service";
import { billBalances, billPartyActivity } from "../services/bills.service";
import { cashFlowStatement } from "../services/cashFlow.service";

const router = Router();
router.use(authenticate, authorize("ADMIN", "ACCOUNTANT"));
const financeWrite = authorize("ACCOUNTANT");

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

const ledgerInput = z.object({
  code: z.string().trim().toUpperCase().regex(/^[A-Z0-9][A-Z0-9-]{0,15}$/),
  name: z.string().trim().min(1).max(100),
  group: z.nativeEnum(LedgerGroup),
});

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

const money = z.string().regex(/^\d{1,14}(?:\.\d{1,2})?$/).transform(value => new Prisma.Decimal(value));
const header = z.object({
  postingDate: z.string().regex(/^\d{4}\/\d{2}\/\d{2}$/),
  narration: z.string().trim().min(1).max(500),
  requestKey: z.string().uuid(),
});
const voucher = header.extend({
  kind: z.enum(["PAYMENT", "CONTRA", "RECEIPT"]),
  fromLedgerId: z.string().min(1).max(64),
  toLedgerId: z.string().min(1).max(64),
  amount: money,
});
const manualJournal = header.extend({
  kind: z.literal("JOURNAL"),
  lines: z.array(z.object({
    ledgerId: z.string().min(1).max(64),
    debit: money,
    credit: money,
  })).min(2).max(30),
});
const posting = z.union([voucher, manualJournal]);
const isStockManaged = (ledger: { inventoryRole: string | null }) =>
  ledger.inventoryRole !== null && ledger.inventoryRole !== "INPUT_VAT" && ledger.inventoryRole !== "OUTPUT_VAT";
const liquidGroups: ReadonlySet<LedgerGroup> = new Set([LedgerGroup.CASH_IN_HAND, LedgerGroup.BANK_ACCOUNTS]);
const reportingDate = z.string().regex(/^\d{4}\/\d{2}\/\d{2}$/);

const feeRecognitionPeriod = z.object({
  academicYearId: z.string().min(1),
  month: z.string().refine(month => nepaliMonths.includes(month), "Choose a valid fee month."),
});

router.get("/fee-recognition", async (req, res) => {
  const { academicYearId, month } = feeRecognitionPeriod.parse(req.query);
  const schoolId = getSchoolId(req);
  const { data } = await prisma.$transaction(tx => previewFeeRecognition(tx, { schoolId, academicYearId, month }),
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
  res.json({ data });
});

router.post("/fee-recognition", financeWrite, async (req, res) => {
  const { academicYearId, month, fingerprint } = feeRecognitionPeriod.extend({
    fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
  }).parse(req.body);
  const schoolId = getSchoolId(req);
  const result = await prisma.$transaction(async tx => {
    await lockBooks(tx, schoolId);
    return recognizeFeeMonth(tx, { schoolId, academicYearId, month }, fingerprint, req.user!.userId);
  }, { timeout: 15000 });
  res.status(result.created ? 201 : 200).json({ data: result.journal });
});

router.get("/ledgers", async (req, res) => {
  const schoolId = getSchoolId(req);
  const { asOf } = z.object({ asOf: reportingDate.optional() }).parse(req.query);
  if (asOf) assertPostingDate(asOf);
  const [ledgers, totals] = await prisma.$transaction(tx => Promise.all([
    tx.accountingLedger.findMany({ where: { schoolId }, orderBy: { code: "asc" } }),
    tx.accountingLine.groupBy({
      by: ["ledgerId"],
      where: { schoolId, ...(asOf ? { journal: { postingDate: { lte: asOf } } } : {}) },
      _sum: { debit: true, credit: true },
    }),
  ]), { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
  const totalsByLedger = new Map(totals.map(row => [row.ledgerId, row._sum]));
  res.json({ data: ledgers.map(ledger => {
    const { id, code, name, group, inventoryRole, feeRole } = ledger;
    const total = totalsByLedger.get(id);
    const debit = total?.debit ?? new Prisma.Decimal(0);
    const credit = total?.credit ?? new Prisma.Decimal(0);
    return {
      id, code, name, group, feeRole, managedByStock: isStockManaged({ inventoryRole }),
      canEdit: canEditLedger(ledger), hasPostings: Boolean(total),
      debit: debit.toFixed(2), credit: credit.toFixed(2), balance: debit.minus(credit).toFixed(2),
    };
  }) });
});

router.post("/ledgers/starter", financeWrite, async (req, res) => {
  const schoolId = getSchoolId(req);
  const result = await prisma.$transaction(async tx => {
    await lockBooks(tx, schoolId);
    return tx.accountingLedger.createMany({
      data: starterLedgers.map(ledger => ({ ...ledger, schoolId })),
      skipDuplicates: true,
    });
  });
  res.status(201).json({ data: { created: result.count } });
});

router.post("/ledgers", financeWrite, async (req, res) => {
  const { code, name, group } = ledgerInput.parse(req.body);
  const schoolId = getSchoolId(req);
  const ledger = await prisma.$transaction(async tx => {
    await lockBooks(tx, schoolId);
    return tx.accountingLedger.create({
      data: { code, name, group, schoolId },
      select: { id: true, code: true, name: true, group: true },
    });
  });
  res.status(201).json({ data: ledger });
});

router.patch("/ledgers/:id", financeWrite, async (req, res) => {
  const { confirmReclassification, ...input } = ledgerInput.extend({ confirmReclassification: z.boolean().optional() }).parse(req.body);
  const schoolId = getSchoolId(req);
  const ledger = await prisma.$transaction(async tx => {
    await lockBooks(tx, schoolId);
    const current = await tx.accountingLedger.findFirst({ where: { schoolId, id: req.params.id } });
    if (!current) throw new AppError("Ledger not found", 404);
    if (!canEditLedger(current)) throw new AppError("This ledger is managed by automatic posting or reporting.", 409);
    if (input.group !== current.group) {
      const used = await tx.accountingLine.findFirst({ where: { schoolId, ledgerId: current.id }, select: { id: true } });
      if (used && !canReclassifyPostedLedger(current.group, input.group)) {
        throw new AppError("This group change would alter the accounting classification of posted vouchers.", 409);
      }
      if (used && !confirmReclassification) {
        throw new AppError("Refresh the chart and confirm the change to past reports before changing this group.", 409);
      }
    }
    if (input.code !== current.code) {
      const duplicate = await tx.accountingLedger.findUnique({
        where: { schoolId_code: { schoolId, code: input.code } }, select: { id: true },
      });
      if (duplicate) throw new AppError("A ledger already uses this code.", 409);
    }
    const before = { code: current.code, name: current.name, group: current.group };
    if (input.code === before.code && input.name === before.name && input.group === before.group) {
      return { id: current.id, ...before };
    }
    if (input.name !== current.name) {
      await tx.stockDocument.updateMany({
        where: { schoolId, partyLedgerId: current.id, partyName: null }, data: { partyName: current.name },
      });
    }
    const updated = await tx.accountingLedger.update({
      where: { id: current.id }, data: input, select: { id: true, code: true, name: true, group: true },
    });
    await tx.auditLog.create({
      data: {
        userId: req.user!.userId, action: "ACCOUNTING_LEDGER_UPDATED", entity: "AccountingLedger", entityId: current.id,
        detail: { before, after: input }, ipAddress: req.ip ?? null,
      },
    });
    return updated;
  });
  res.json({ data: ledger });
});

router.get("/journals", async (req, res) => {
  const schoolId = getSchoolId(req);
  const query = z.object({ before: z.coerce.number().int().positive().max(2_147_483_647).optional() }).parse(req.query);
  const limit = 30;
  const journals = await prisma.accountingJournal.findMany({
    where: { schoolId, ...(query.before ? { number: { lt: query.before } } : {}) },
    orderBy: { number: "desc" },
    take: limit + 1,
    select: journalSelect,
  });
  const page = journals.slice(0, limit);
  const receiptNumbers = page.flatMap(journal => journal.feeReceiptNumber ?? []);
  const payments = receiptNumbers.length ? await prisma.feePayment.findMany({
    where: { receiptNumber: { in: receiptNumbers }, academicYear: { schoolId } },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: { ...feeReceiptPartiesSelect, receiptNumber: true, paymentDate: true, paidMonth: true, academicYear: { select: { yearBS: true } } },
  }) : [];
  const byReceipt = groupByKey(payments, payment => payment.receiptNumber);
  const rows = page.map(journal => {
    const items = byReceipt.get(journal.feeReceiptNumber) ?? [];
    return {
      ...journal,
      feeTiming: journal.feeReceiptNumber ? feeReceiptTiming(items).feeTiming : null,
      receiptParties: items.length ? feeReceiptParties(items[0]) : null,
    };
  });
  res.json({ data: { journals: rows, nextBefore: journals.length > limit ? page[limit - 1].number : null } });
});

router.get("/day-book", async (req, res) => {
  const { date } = z.object({ date: reportingDate }).parse(req.query);
  assertPostingDate(date);
  const schoolId = getSchoolId(req);
  const vouchers = await prisma.accountingJournal.findMany({
    where: { schoolId, postingDate: date },
    orderBy: { number: "asc" },
    select: {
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
    },
  });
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
  res.json({
    data: {
      date,
      totals: {
        purchases: totals.PURCHASE.toFixed(2), purchaseReturns: totals.DEBIT_NOTE.toFixed(2),
        netPurchases: totals.PURCHASE.minus(totals.DEBIT_NOTE).toFixed(2),
        sales: totals.SALE.toFixed(2), salesReturns: totals.CREDIT_NOTE.toFixed(2),
        netSales: totals.SALE.minus(totals.CREDIT_NOTE).toFixed(2),
      },
      vouchers: rows,
    },
  });
});

function statementRange(query: unknown) {
  const { from, to } = z.object({ from: reportingDate, to: reportingDate }).parse(query);
  assertPostingDate(from);
  assertPostingDate(to);
  if (from > to) throw new AppError("The start date must be on or before the end date.");
  return { from, to };
}

router.get("/financial-statements", async (req, res) => {
  const { from, to } = statementRange(req.query);
  res.json({ data: await financialStatements(getSchoolId(req), from, to) });
});

router.get("/cash-flow", async (req, res) => {
  const { from, to } = statementRange(req.query);
  res.json({ data: await cashFlowStatement(getSchoolId(req), from, to) });
});

router.get("/fee-clearing", async (req, res) => {
  const { date, page } = z.object({
    date: reportingDate, page: z.coerce.number().int().min(1).max(100_000).default(1),
  }).parse(req.query);
  assertPostingDate(date);
  const schoolId = getSchoolId(req);
  const data = await prisma.$transaction(async tx => {
    const ledger = await tx.accountingLedger.findUnique({
      where: { schoolId_feeRole: { schoolId, feeRole: "RECEIPTS_CLEARING" } }, select: { id: true },
    });
    if (!ledger) return { total: "0.00", otherEntries: "0.00", pages: 0, rows: [] };
    return feeClearingDetails(tx, schoolId, ledger.id, date, page);
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
  res.json({ data });
});

router.get("/bills", async (req, res) => {
  const schoolId = getSchoolId(req);
  const { asOf } = z.object({ asOf: reportingDate }).parse(req.query);
  assertPostingDate(asOf);
  const data = await prisma.$transaction(tx => billBalances(tx, schoolId, asOf),
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
  res.json({ data });
});

router.get("/bills/activity", async (req, res) => {
  const schoolId = getSchoolId(req);
  const { asOf, ledgerId, side, before } = z.object({
    asOf: reportingDate, ledgerId: z.string().min(1).max(64), side: z.enum(["payable", "receivable"]),
    before: z.coerce.number().int().positive().max(2_147_483_647).optional(),
  }).parse(req.query);
  assertPostingDate(asOf);
  const data = await prisma.$transaction(tx => billPartyActivity(tx, schoolId, ledgerId, side, asOf, before),
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
  res.json({ data });
});

router.get("/ledger-statement", async (req, res) => {
  const { date, ledgerId } = z.object({ date: reportingDate, ledgerId: z.string().min(1).max(64) }).parse(req.query);
  assertPostingDate(date);
  const schoolId = getSchoolId(req);
  const data = await prisma.$transaction(async tx => {
    const ledger = await tx.accountingLedger.findFirst({
      where: { id: ledgerId, schoolId }, select: { id: true, code: true, name: true },
    });
    if (!ledger) throw new AppError("Choose a ledger from this school’s chart of accounts.", 404);

    const [opening, lines] = await Promise.all([
      tx.accountingLine.aggregate({
        where: { schoolId, ledgerId, journal: { postingDate: { lt: date } } },
        _sum: { debit: true, credit: true },
      }),
      tx.accountingLine.findMany({
        where: { schoolId, ledgerId, journal: { postingDate: date } },
        orderBy: [{ journal: { number: "asc" } }, { position: "asc" }],
        select: {
          debit: true, credit: true,
          journal: { select: { id: true, kind: true, number: true, feeReceiptNumber: true, narration: true } },
        },
      }),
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
  res.json({ data });
});

const bankMatchSelect = {
  id: true, statementReference: true, statementDate: true, amount: true,
  bankLedger: { select: { code: true, name: true } },
  journal: { select: { feeReceiptNumber: true, postingDate: true } },
} satisfies Prisma.BankReconciliationMatchSelect;

router.get("/bank-reconciliation", async (req, res) => {
  const schoolId = getSchoolId(req);
  const matches = await prisma.bankReconciliationMatch.findMany({
    where: { schoolId },
    orderBy: [{ matchedAt: "desc" }, { id: "desc" }],
    take: 30,
    select: bankMatchSelect,
  });
  const receiptNumbers = matches.flatMap(({ journal }) => journal.feeReceiptNumber ?? []);
  const corrections = receiptNumbers.length ? await prisma.feePayment.findMany({
    where: { academicYear: { schoolId }, receiptNumber: { in: receiptNumbers }, deletedAt: { not: null } },
    distinct: ["receiptNumber"],
    select: { receiptNumber: true },
  }) : [];
  const correctedReceipts = new Set(corrections.map(payment => payment.receiptNumber));
  res.json({ data: matches.map(match => ({ ...match, receiptCorrected: correctedReceipts.has(match.journal.feeReceiptNumber) })) });
});

router.post("/bank-reconciliation", financeWrite, async (req, res) => {
  const schoolId = getSchoolId(req);
  const { statementReference, statementDate, feeReceiptNumber, amount } = z.object({
    statementReference: z.string().trim().min(1).max(120),
    statementDate: reportingDate,
    feeReceiptNumber: z.string().trim().min(1).max(100),
    amount: money.refine(value => value.gt(0), "Enter a positive bank deposit amount."),
  }).parse(req.body);
  assertPostingDate(statementDate);
  if (statementDate > todayInNepalBS()) throw new AppError("Choose a statement date up to today.");

  const result = await prisma.$transaction(async tx => {
    // Use the same school lock as fee posting and corrections. A match only records the link.
    await lockBooks(tx, schoolId);
    const journal = await tx.accountingJournal.findUnique({
      where: { schoolId_feeReceiptNumber: { schoolId, feeReceiptNumber } },
      select: {
        id: true, kind: true,
        lines: {
          where: { debit: { gt: 0 }, ledger: { group: "BANK_ACCOUNTS", feeRole: "BANK" } },
          select: { ledgerId: true, debit: true },
        },
      },
    });
    if (!journal) throw new AppError("No posted fee voucher was found for that receipt.", 404);
    if (journal.kind !== "RECEIPT" || journal.lines.length !== 1) {
      throw new AppError("Choose a fee receipt posted to Bank.", 409);
    }
    const [bankLine] = journal.lines;
    const existing = await tx.bankReconciliationMatch.findUnique({
      where: { schoolId_journalId: { schoolId, journalId: journal.id } }, select: bankMatchSelect,
    });
    if (existing) {
      if (existing.statementDate === statementDate && existing.statementReference === statementReference && existing.amount.eq(amount)) {
        return { match: existing, created: false };
      }
      throw new AppError("This fee receipt is already matched to a statement entry.", 409);
    }
    if (!bankLine.debit.eq(amount)) {
      throw new AppError(`The statement amount must match the receipt's bank deposit of Rs ${bankLine.debit.toFixed(2)}.`, 409);
    }
    const wasCorrected = await tx.feePayment.findFirst({
      where: { academicYear: { schoolId }, receiptNumber: feeReceiptNumber, deletedAt: { not: null } },
      select: { id: true },
    });
    if (wasCorrected) throw new AppError("This receipt has a correction and cannot be matched as a full deposit.", 409);

    const usedReference = await tx.bankReconciliationMatch.findUnique({
      where: { schoolId_bankLedgerId_statementReference: { schoolId, bankLedgerId: bankLine.ledgerId, statementReference } },
      select: { id: true },
    });
    if (usedReference) throw new AppError("This bank statement reference is already matched.", 409);

    const match = await tx.bankReconciliationMatch.create({
      data: { schoolId, journalId: journal.id, bankLedgerId: bankLine.ledgerId, statementDate, statementReference, amount, matchedById: req.user!.userId },
      select: bankMatchSelect,
    });
    return { match, created: true };
  });
  res.status(result.created ? 201 : 200).json({ data: result.match });
});

router.post("/journals", financeWrite, async (req, res) => {
  const input = posting.parse(req.body);
  const schoolId = getSchoolId(req);
  assertPostingDate(input.postingDate);

  const zero = new Prisma.Decimal(0);
  const lines = input.kind === "JOURNAL" ? input.lines : [
    { ledgerId: input.toLedgerId, debit: input.amount, credit: zero },
    { ledgerId: input.fromLedgerId, debit: zero, credit: input.amount },
  ];
  const ledgerIds = [...new Set(lines.map(line => line.ledgerId))];
  if (ledgerIds.length < 2) throw new AppError("Choose at least two different ledgers.");
  if (lines.some(line => line.debit.greaterThan(0) === line.credit.greaterThan(0))) {
    throw new AppError("Each journal line needs either a positive debit or a positive credit.");
  }
  const debit = lines.reduce((sum, line) => sum.plus(line.debit), zero);
  const credit = lines.reduce((sum, line) => sum.plus(line.credit), zero);
  if (!debit.equals(credit)) throw new AppError("Total debit and total credit must match.");

  const requestHash = createHash("sha256").update(JSON.stringify({
    kind: input.kind, date: input.postingDate, narration: input.narration, lines,
  })).digest("hex");
  const result = await prisma.$transaction(async tx => {
    // Serialize voucher numbering and retries for this school.
    await lockBooks(tx, schoolId);
    const prior = await tx.accountingJournal.findUnique({
      where: { schoolId_requestKey: { schoolId, requestKey: input.requestKey } },
      select: { ...journalSelect, requestHash: true },
    });
    if (prior) {
      const { requestHash: priorHash, ...journal } = prior;
      if (priorHash !== requestHash) throw new AppError("This posting request was already used for another voucher.", 409);
      return { journal, created: false };
    }

    const ledgers = await tx.accountingLedger.findMany({
      where: { schoolId, id: { in: ledgerIds } },
      select: { id: true, name: true, group: true, inventoryRole: true },
    });
    if (ledgers.length !== ledgerIds.length) throw new AppError("Choose ledgers from this school’s chart of accounts.");
    if (ledgers.some(isStockManaged)) throw new AppError("Post to inventory system ledgers through Purchases, Sales, or their returns.");
    if (input.kind !== "JOURNAL") {
      const groups = new Map(ledgers.map(ledger => [ledger.id, ledger.group]));
      const fromLiquid = liquidGroups.has(groups.get(input.fromLedgerId)!);
      const toLiquid = liquidGroups.has(groups.get(input.toLedgerId)!);
      if (input.kind === "RECEIPT") {
        if (!toLiquid) throw new AppError("Receive the payment into a cash or bank ledger.");
        if (fromLiquid) throw new AppError("Use a contra voucher for transfers between cash and bank ledgers.");
      } else {
        if (!fromLiquid) throw new AppError("Pay from a cash or bank ledger.");
        if (input.kind === "CONTRA" && !toLiquid) throw new AppError("Transfers must go to another cash or bank ledger.");
        if (input.kind === "PAYMENT" && toLiquid) throw new AppError("Use a contra voucher for transfers between cash and bank ledgers.");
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
      createdById: req.user!.userId, requestKey: input.requestKey, requestHash,
      lines: lines.map(({ ledgerId, debit, credit }) => ({ ledgerId, debit, credit })),
    });
    return { journal, created: true };
  });
  res.status(result.created ? 201 : 200).json({ data: result.journal });
});

export default router;
