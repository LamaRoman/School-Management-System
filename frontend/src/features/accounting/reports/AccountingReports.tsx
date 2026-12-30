"use client";

import { useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import useSWR from "swr";
import BSDatePicker from "@/components/ui/BSDatePicker";
import { FeeClearingDetails } from "./FeeClearingDetails";
import { FinancialStatements, statementTitles, type StatementView } from "./FinancialStatements";
import { getNextDayBS, getPreviousDayBS, getTodayBS } from "@/lib/bsDate";
import { formatBalance, formatMoney, voucherReference, voucherTypes, type VoucherKind } from "../presentation";

interface LedgerOption { id: string; code: string; name: string; feeRole?: string | null }
interface StatementData {
  openingBalance: string;
  closingBalance: string;
  debit: string;
  credit: string;
  entries: { id: string; kind: VoucherKind; number: number; feeReceiptNumber: string | null; narration: string; debit: string; credit: string; balance: string }[];
}

function ReportError({ onRetry, report }: { onRetry: () => void; report: string }) {
  return <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">
    Could not load {report}. <button type="button" className="font-semibold underline" onClick={onRetry}>Retry</button>
  </p>;
}

function LedgerStatement({ date, ledgers, ledgerId, onLedgerChange }: {
  date: string; ledgers: LedgerOption[]; ledgerId: string; onLedgerChange: (ledgerId: string) => void;
}) {
  const result = useSWR<StatementData>(ledgerId
    ? `/accounting/ledger-statement?date=${encodeURIComponent(date)}&ledgerId=${encodeURIComponent(ledgerId)}`
    : null);
  const data = result.data;
  return (
    <section className="card space-y-4 p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-bold text-primary">Ledger Statement</h2>
        <label className="min-w-60 text-sm font-medium text-primary">Ledger
          <select className="input mt-1 w-full" value={ledgerId} onChange={event => onLedgerChange(event.target.value)}>
            <option value="">Choose a ledger</option>
            {ledgers.map(ledger => <option key={ledger.id} value={ledger.id}>{ledger.code} · {ledger.name}</option>)}
          </select>
        </label>
      </div>
      {!ledgerId && <p className="text-sm text-slate-600">Choose a ledger to see its balance at the start and end of the selected date.</p>}
      {result.error ? <ReportError report="the ledger statement" onRetry={() => void result.mutate()} />
        : ledgerId && (!data ? <p role="status" className="text-sm text-slate-600">Loading ledger statement…</p>
        : <>
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[
              ["Opening balance", formatBalance(data.openingBalance)],
              ["Day’s debits", formatMoney(data.debit)],
              ["Day’s credits", formatMoney(data.credit)],
              ["Closing balance", formatBalance(data.closingBalance)],
            ].map(([label, value]) => (
              <div key={label} className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                <dt className="text-xs text-slate-600">{label}</dt><dd className="mt-1 font-bold text-primary">{value}</dd>
              </div>
            ))}
          </dl>
          {ledgers.find(ledger => ledger.id === ledgerId)?.feeRole === "RECEIPTS_CLEARING" && <FeeClearingDetails key={date} date={date} />}
          {data.entries.length ? (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-slate-100 text-left text-xs text-slate-700">
                  <tr>{["Voucher", "Narration", "Debit", "Credit", "Running balance"].map(label => <th key={label} scope="col" className="whitespace-nowrap px-3 py-2">{label}</th>)}</tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.entries.map(entry => (
                    <tr key={entry.id}>
                      <td className="whitespace-nowrap px-3 py-2 font-semibold text-primary">{voucherReference(entry)}</td><td className="px-3 py-2">{entry.feeReceiptNumber ? "School fees" : entry.narration}</td>
                      <td className="whitespace-nowrap px-3 py-2 tabular-nums">{formatMoney(entry.debit)}</td><td className="whitespace-nowrap px-3 py-2 tabular-nums">{formatMoney(entry.credit)}</td>
                      <td className="whitespace-nowrap px-3 py-2 font-semibold tabular-nums">{formatBalance(entry.balance)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <p className="text-sm text-slate-600">No activity on this date. The opening balance carries forward.</p>}
        </>)}
    </section>
  );
}

const reportChoices = { ledger: "Ledger Statement", ...statementTitles };
type Report = "ledger" | StatementView;

export function AccountingReports({ ledgers, ledgerId, onLedgerChange, initialReport = "trialBalance" }: {
  ledgers: LedgerOption[]; ledgerId: string; onLedgerChange: (ledgerId: string) => void; initialReport?: Report;
}) {
  const [date, setDate] = useState(getTodayBS);
  const [report, setReport] = useState<Report>(initialReport);
  const [to, setTo] = useState(getTodayBS);
  const [from, setFrom] = useState(() => `${to.slice(0, 7)}/01`);
  const daily = report === "ledger";
  const picker = (
    <label className="label min-w-48">
      Report
      <select aria-label="Report" className="input mt-1" value={report} onChange={event => setReport(event.target.value as Report)}>
        {(Object.keys(reportChoices) as Report[]).map(id => <option key={id} value={id}>{reportChoices[id]}</option>)}
      </select>
    </label>
  );
  return (
    <div className="space-y-4">
      <div className="card flex flex-wrap items-end gap-x-5 gap-y-3 p-4">
        {picker}
        {daily ? <div className="flex flex-wrap items-end gap-1">
          <BSDatePicker label="Report date (BS)" value={date} onChange={setDate} />
          <button type="button" aria-label="Previous day" className="btn-ghost min-h-9" onClick={() => setDate(getPreviousDayBS(date))}><ChevronLeft size={16} /></button>
          <button type="button" aria-label="Next day" className="btn-ghost min-h-9" onClick={() => setDate(getNextDayBS(date))}><ChevronRight size={16} /></button>
          <button type="button" className="btn-ghost min-h-9 text-sm" onClick={() => setDate(getTodayBS())}>Today</button>
        </div> : <div className="flex flex-wrap items-end gap-2">
          {report !== "trialBalance" && <BSDatePicker label="Period start (BS)" value={from} onChange={setFrom} />}
          <BSDatePicker label={report === "profitAndLoss" || report === "cashFlow" ? "Period end (BS)" : "As of (BS)"} value={to} onChange={setTo} />
        </div>}
      </div>
      {report === "ledger" ? <LedgerStatement date={date} ledgers={ledgers} ledgerId={ledgerId} onLedgerChange={onLedgerChange} />
        : <FinancialStatements view={report} from={from} to={to} />}
    </div>
  );
}
