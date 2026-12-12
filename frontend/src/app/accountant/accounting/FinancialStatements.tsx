"use client";

import { useState } from "react";
import useSWR from "swr";
import BSDatePicker from "@/components/ui/BSDatePicker";
import { formatBSDateLong, getTodayBS } from "@/lib/bsDate";
import { formatMoney, signedMoney } from "./presentation";

export const statementTitles = {
  trialBalance: "Trial Balance",
  profitAndLoss: "Profit & Loss",
  balanceSheet: "Balance Sheet",
  cashFlow: "Cash Flow Statement",
};

export type StatementView = keyof typeof statementTitles;

interface StatementLine { id: string; code: string; name: string; amount: string }

interface StatementData {
  from: string;
  to: string;
  trialBalance: {
    rows: { id: string; code: string; name: string; debit: string; credit: string }[];
    totalDebit: string; totalCredit: string; difference: string;
  };
  profitAndLoss: {
    income: StatementLine[]; expenses: StatementLine[];
    totalIncome: string; totalExpenses: string; netResult: string;
  };
  balanceSheet: {
    assets: StatementLine[]; liabilities: StatementLine[]; equity: StatementLine[];
    totalAssets: string; totalLiabilities: string; totalEquity: string; liabilitiesAndEquity: string;
    resultBeforePeriod: string; periodResult: string; difference: string;
  };
}

function Totals({ rows }: { rows: [string, string][] }) {
  return (
    <dl className="rounded-lg border border-slate-200 bg-slate-50 px-4">
      {rows.map(([label, amount]) => (
        <div key={label} className="flex justify-between gap-4 border-b border-slate-200 py-2.5 text-sm last:border-0">
          <dt className="font-semibold text-primary">{label}</dt>
          <dd className="whitespace-nowrap font-bold tabular-nums text-primary">{signedMoney(amount)}</dd>
        </div>
      ))}
    </dl>
  );
}

function AccountSection({ title, rows, total, additionalRows = [] }: {
  title: string; rows: StatementLine[]; total: string; additionalRows?: [string, string][];
}) {
  return (
    <section className="min-w-0 rounded-lg border border-slate-200 px-4 py-3">
      <h3 className="font-semibold text-primary">{title}</h3>
      <dl className="mt-2 divide-y divide-slate-100 text-sm">
        {rows.map(row => (
          <div key={row.id} className="flex justify-between gap-3 py-2">
            <dt><span className="mr-2 text-slate-500">{row.code}</span>{row.name}</dt>
            <dd className="whitespace-nowrap tabular-nums">{signedMoney(row.amount)}</dd>
          </div>
        ))}
        {additionalRows.map(([label, amount]) => (
          <div key={label} className="flex justify-between gap-3 py-2">
            <dt>{label}</dt><dd className="whitespace-nowrap tabular-nums">{signedMoney(amount)}</dd>
          </div>
        ))}
        <div className="flex justify-between gap-3 border-t border-slate-200 py-2 font-semibold text-primary">
          <dt>Total {title.toLowerCase()}</dt><dd className="whitespace-nowrap tabular-nums">{signedMoney(total)}</dd>
        </div>
      </dl>
    </section>
  );
}

function TrialBalance({ data }: { data: StatementData["trialBalance"] }) {
  return (
    <>
      <div className="overflow-x-auto">
        <table className="w-full text-sm" aria-label="Closing ledger balances">
          <thead><tr className="table-header text-left">
            <th scope="col" className="px-3 py-2">Ledger</th>
            <th scope="col" className="px-3 py-2 text-right">Debit</th>
            <th scope="col" className="px-3 py-2 text-right">Credit</th>
          </tr></thead>
          <tbody className="divide-y divide-slate-100">
            {data.rows.map(row => (
              <tr key={row.id}>
                <th scope="row" className="px-3 py-2 text-left font-medium"><span className="mr-2 text-slate-500">{row.code}</span>{row.name}</th>
                <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{row.debit === "0.00" ? "—" : formatMoney(row.debit)}</td>
                <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{row.credit === "0.00" ? "—" : formatMoney(row.credit)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot><tr className="border-t border-slate-200 font-bold text-primary">
            <th scope="row" className="px-3 py-2 text-left">Total</th>
            <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{formatMoney(data.totalDebit)}</td>
            <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{formatMoney(data.totalCredit)}</td>
          </tr></tfoot>
        </table>
      </div>
      <p className={data.difference === "0.00" ? "text-sm text-emerald-700" : "text-sm text-red-700"}>
        Debit minus credit {signedMoney(data.difference)}
      </p>
    </>
  );
}

function ProfitAndLoss({ data }: { data: StatementData["profitAndLoss"] }) {
  return (
    <>
      <div className="grid gap-4 lg:grid-cols-2">
        <AccountSection title="Income" rows={data.income} total={data.totalIncome} />
        <AccountSection title="Expenses" rows={data.expenses} total={data.totalExpenses} />
      </div>
      <Totals rows={[[data.netResult.startsWith("-") ? "Net loss" : "Net profit", data.netResult]]} />
      <p className="text-sm text-slate-600">Fee receipts posted to School Fee Receipts Clearing appear under liabilities on the Balance Sheet. This report uses the income and expense ledgers in your books.</p>
    </>
  );
}

function BalanceSheet({ data }: { data: StatementData["balanceSheet"] }) {
  return (
    <>
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <AccountSection title="Assets" rows={data.assets} total={data.totalAssets} />
        <div className="space-y-4">
          <AccountSection title="Liabilities" rows={data.liabilities} total={data.totalLiabilities} />
          <AccountSection title="Equity" rows={data.equity} total={data.totalEquity} additionalRows={[
            ["Net result before period", data.resultBeforePeriod], ["Net result for period", data.periodResult],
          ]} />
        </div>
      </div>
      <Totals rows={[
        ["Total assets", data.totalAssets], ["Total liabilities and equity", data.liabilitiesAndEquity], ["Difference", data.difference],
      ]} />
      {data.difference !== "0.00" && <p role="alert" className="text-sm text-red-700">Assets and liabilities plus equity differ. Review the Trial Balance.</p>}
    </>
  );
}

const cashFlowLabels = {
  operating: "Operating activities",
  investing: "Investing activities",
  financing: "Financing activities",
  openingEntries: "Opening balance entries posted in period",
  unclassified: "Cash movements to review",
};

interface CashFlowData {
  from: string; to: string;
  openingBalance: string; netChange: string; closingBalance: string;
  sections: { section: keyof typeof cashFlowLabels; inflows: string; outflows: string; net: string }[];
  unclassifiedVouchers: { number: number; date: string; narration: string; amount: string }[];
}

function CashFlow({ data }: { data: CashFlowData }) {
  return (
    <>
      <p className="text-sm text-slate-600">Cash, petty cash, and bank movements by posted voucher. Transfers between those accounts cancel out.</p>
      <div className="overflow-x-auto">
        <table className="w-full text-sm" aria-label="Cash flows by activity">
          <thead><tr className="table-header text-left">
            <th scope="col" className="px-3 py-2">Activity</th>
            <th scope="col" className="px-3 py-2 text-right">Money in</th>
            <th scope="col" className="px-3 py-2 text-right">Money out</th>
            <th scope="col" className="px-3 py-2 text-right">Net movement</th>
          </tr></thead>
          <tbody className="divide-y divide-slate-100">
            {data.sections.map(row => (
              <tr key={row.section}>
                <th scope="row" className="px-3 py-2 text-left font-medium">{cashFlowLabels[row.section]}</th>
                <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{formatMoney(row.inflows)}</td>
                <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{formatMoney(row.outflows)}</td>
                <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{signedMoney(row.net)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Totals rows={[
        ["Opening cash and bank balance", data.openingBalance], ["Net change", data.netChange],
        ["Closing cash and bank balance", data.closingBalance],
      ]} />
      {data.unclassifiedVouchers.length > 0 && <section className="space-y-2">
        <h4 className="font-semibold text-primary">Vouchers to review</h4>
        <ul className="divide-y divide-slate-100 text-sm">
          {data.unclassifiedVouchers.map(voucher => (
            <li key={voucher.number} className="flex flex-wrap justify-between gap-2 py-2">
              <span>Voucher #{voucher.number} · {formatBSDateLong(voucher.date)} · {voucher.narration}</span>
              <span className="whitespace-nowrap tabular-nums">{signedMoney(voucher.amount)}</span>
            </li>
          ))}
        </ul>
      </section>}
    </>
  );
}

const firstOfMonth = (date: string) => `${date.slice(0, 7)}/01`;

export function FinancialStatements({ view }: { view: StatementView }) {
  const [to, setTo] = useState(getTodayBS);
  const [from, setFrom] = useState(() => firstOfMonth(to));
  const showPeriod = view !== "trialBalance";
  const start = showPeriod ? from : firstOfMonth(to);
  const validDates = Boolean(start && to && start <= to);
  const showCashFlow = view === "cashFlow";
  const query = new URLSearchParams({ from: start, to });
  const statements = useSWR<StatementData>(validDates && !showCashFlow ? `/accounting/financial-statements?${query}` : null);
  const cashFlow = useSWR<CashFlowData>(validDates && showCashFlow ? `/accounting/cash-flow?${query}` : null);
  const result = showCashFlow ? cashFlow : statements;
  const data = result.data;
  const showEnd = view === "profitAndLoss" || showCashFlow;

  return (
    <section className="card space-y-4 p-4 sm:p-5" aria-labelledby="financial-statement-title">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h3 id="financial-statement-title" className="text-lg font-bold text-primary">{statementTitles[view]}</h3>
          {data && <p className="mt-1 text-sm text-slate-600">{showEnd
            ? `${formatBSDateLong(data.from)} to ${formatBSDateLong(data.to)}`
            : `As of ${formatBSDateLong(data.to)}`}</p>}
        </div>
        <div className="flex flex-wrap gap-2">
          {showPeriod && <BSDatePicker label="Period start (BS)" value={from} onChange={setFrom} />}
          <BSDatePicker label={showEnd ? "Period end (BS)" : "As of (BS)"} value={to} onChange={setTo} />
        </div>
      </div>
      {!validDates ? <p role="alert" className="text-sm text-red-700">Choose dates with the period start on or before the end date.</p>
        : result.error ? <p role="alert" className="text-sm text-red-700">Could not load the statement. <button type="button" className="underline" onClick={() => void result.mutate()}>Retry</button></p>
        : !data ? <p role="status" className="text-sm text-slate-600">Loading statement…</p>
        : "sections" in data ? <CashFlow data={data} />
        : <>
          {data.trialBalance.rows.length === 0 && <p className="text-sm text-slate-600">No vouchers had been posted by this date.</p>}
          {view === "trialBalance" ? <TrialBalance data={data.trialBalance} />
            : view === "profitAndLoss" ? <ProfitAndLoss data={data.profitAndLoss} />
            : <BalanceSheet data={data.balanceSheet} />}
        </>}
    </section>
  );
}
