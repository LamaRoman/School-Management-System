import * as repository from "./financialStatements.repository";
import { LedgerGroup,Prisma } from "@prisma/client";

const classes = {
  CASH_IN_HAND: "assets",
  BANK_ACCOUNTS: "assets",
  CURRENT_ASSETS: "assets",
  SUNDRY_DEBTORS: "assets",
  FIXED_ASSETS: "assets",
  CURRENT_LIABILITIES: "liabilities",
  SUNDRY_CREDITORS: "liabilities",
  DUTIES_AND_TAXES: "liabilities",
  CAPITAL_ACCOUNT: "equity",
  DIRECT_INCOME: "income",
  INDIRECT_INCOME: "income",
  DIRECT_EXPENSES: "expenses",
  INDIRECT_EXPENSES: "expenses",
} as const satisfies Record<LedgerGroup, string>;

export async function financialStatements(schoolId: string, from: string, to: string) {
  const ledgers = await repository.listLedgerTotals(schoolId, from, to);
  const zero = new Prisma.Decimal(0);
  type StatementLine = { id: string; code: string; name: string; amount: string };
  const accounts = {
    assets: [] as StatementLine[],
    liabilities: [] as StatementLine[],
    equity: [] as StatementLine[],
    income: [] as StatementLine[],
    expenses: [] as StatementLine[],
  };
  const totals = { assets: zero, liabilities: zero, equity: zero, income: zero, expenses: zero };
  let totalDebit = zero;
  let totalCredit = zero;
  let accumulatedResult = zero;

  const trialRows = ledgers.map(({ id, code, name, group, debit, credit, periodDebit, periodCredit }) => {
    const balance = debit.minus(credit);
    const closingDebit = Prisma.Decimal.max(balance, 0);
    const closingCredit = Prisma.Decimal.max(balance.negated(), 0);
    totalDebit = totalDebit.plus(closingDebit);
    totalCredit = totalCredit.plus(closingCredit);

    const kind = group === "DUTIES_AND_TAXES" && balance.isPositive() ? "assets" : classes[group];
    const isProfitAndLoss = kind === "income" || kind === "expenses";
    if (isProfitAndLoss) accumulatedResult = accumulatedResult.minus(balance);
    const reportBalance = isProfitAndLoss ? periodDebit.minus(periodCredit) : balance;
    const amount = kind === "assets" || kind === "expenses" ? reportBalance : reportBalance.negated();
    totals[kind] = totals[kind].plus(amount);
    if (!amount.isZero()) accounts[kind].push({ id, code, name, amount: amount.toFixed(2) });

    return { id, code, name, debit: closingDebit.toFixed(2), credit: closingCredit.toFixed(2) };
  });

  const netResult = totals.income.minus(totals.expenses);
  const totalEquity = totals.equity.plus(accumulatedResult);
  const liabilitiesAndEquity = totals.liabilities.plus(totalEquity);

  return {
    from, to,
    trialBalance: {
      rows: trialRows, totalDebit: totalDebit.toFixed(2), totalCredit: totalCredit.toFixed(2),
      difference: totalDebit.minus(totalCredit).toFixed(2),
    },
    profitAndLoss: {
      income: accounts.income, expenses: accounts.expenses,
      totalIncome: totals.income.toFixed(2), totalExpenses: totals.expenses.toFixed(2), netResult: netResult.toFixed(2),
    },
    balanceSheet: {
      assets: accounts.assets, liabilities: accounts.liabilities, equity: accounts.equity,
      totalAssets: totals.assets.toFixed(2), totalLiabilities: totals.liabilities.toFixed(2),
      resultBeforePeriod: accumulatedResult.minus(netResult).toFixed(2),
      periodResult: netResult.toFixed(2), totalEquity: totalEquity.toFixed(2),
      liabilitiesAndEquity: liabilitiesAndEquity.toFixed(2), difference: totals.assets.minus(liabilitiesAndEquity).toFixed(2),
    },
  };
}
