"use client";

import { useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import useSWR from "swr";
import BSDatePicker from "@/components/ui/BSDatePicker";
import { FinancialStatements, statementTitles, type StatementView } from "./FinancialStatements";
import { getNextDayBS, getPreviousDayBS, getTodayBS } from "@/lib/bsDate";
import { formatBalance, formatMoney, signedMoney, voucherReference, voucherTypes, type VoucherKind } from "./presentation";

interface LedgerOption { id: string; code: string; name: string }
interface BookVoucher {
  id: string;
  kind: VoucherKind;
  number: number;
  feeReceiptNumber: string | null;
  narration: string;
  amount: string;
  party: string | null;
  items: { item: { name: string; unit: string }; quantity: string; unitPrice: string; amount: string; vatAmount?: string }[];
  lines: { ledger: { name: string }; debit: string; credit: string }[];
}
interface BookData {
  totals: { purchases: string; purchaseReturns: string; netPurchases: string; sales: string; salesReturns: string; netSales: string };
  vouchers: BookVoucher[];
}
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

function TradeTotal({ title, gross, returned, net }: { title: string; gross: string; returned: string; net: string }) {
  return (
    <dl className="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm">
      <div className="flex justify-between gap-2"><dt className="font-semibold text-primary">{title}</dt><dd className="font-semibold">{formatMoney(gross)}</dd></div>
      <div className="flex justify-between gap-2 text-slate-600"><dt>Returns</dt><dd>{formatMoney(returned)}</dd></div>
      <div className="flex justify-between gap-2 border-t border-slate-200 pt-2 font-semibold text-primary"><dt>Net {title.toLowerCase()}</dt><dd>{signedMoney(net)}</dd></div>
    </dl>
  );
}

function DayBook({ date }: { date: string }) {
  const result = useSWR<BookData>(`/accounting/day-book?date=${encodeURIComponent(date)}`);
  const totals = result.data?.totals;
  return (
    <section className="card space-y-4 p-4 sm:p-5">
      <h2 className="text-lg font-bold text-primary">Day Book</h2>
      {result.error ? <ReportError report="the day book" onRetry={() => void result.mutate()} />
        : !result.data || !totals ? <p role="status" className="text-sm text-slate-600">Loading day book…</p>
        : <>
          <div className="grid gap-3 sm:grid-cols-2">
            <TradeTotal title="Purchases" gross={totals.purchases} returned={totals.purchaseReturns} net={totals.netPurchases} />
            <TradeTotal title="Sales" gross={totals.sales} returned={totals.salesReturns} net={totals.netSales} />
          </div>
          {result.data.vouchers.length === 0 && <p className="text-sm text-slate-600">No vouchers posted on this date.</p>}
          <div className="space-y-2">
            {result.data.vouchers.map(voucher => (
              <details key={voucher.id} className="rounded-lg border border-slate-200 px-3 py-2.5 text-sm">
                <summary className="cursor-pointer font-semibold text-primary">
                  {voucherReference(voucher)} · {voucherTypes[voucher.kind].label} · {formatMoney(voucher.amount)}
                </summary>
                <p className="mt-2 text-slate-600">{voucher.party && `${voucher.party} · `}{voucher.feeReceiptNumber ? "School fees" : voucher.narration}</p>
                {voucher.items.length > 0 ? (
                  <div className="mt-2 overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead className="text-left text-xs text-slate-600"><tr>
                        <th scope="col" className="py-1.5">Item</th><th scope="col" className="px-2">Quantity</th>
                        <th scope="col" className="px-2">Unit price</th><th scope="col" className="text-right">Amount before VAT</th>
                        <th scope="col" className="text-right">VAT</th>
                      </tr></thead>
                      <tbody className="divide-y divide-slate-100 border-t border-slate-100">
                        {voucher.items.map(({ item, quantity, unitPrice, amount, vatAmount }, index) => <tr key={index}>
                          <td className="py-1.5">{item.name}</td><td className="whitespace-nowrap px-2">{quantity} {item.unit}</td>
                          <td className="whitespace-nowrap px-2">{formatMoney(unitPrice)}</td><td className="whitespace-nowrap text-right">{formatMoney(amount)}</td>
                          <td className="whitespace-nowrap text-right">{formatMoney(vatAmount ?? "0")}</td>
                        </tr>)}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <ul className="mt-2 divide-y divide-slate-100 border-t border-slate-100">
                    {voucher.lines.map((line, index) => <li key={index} className="flex justify-between gap-2 py-1.5">
                      <span>{line.ledger.name}</span>
                      <span className="whitespace-nowrap">{formatMoney(line.debit === "0" ? line.credit : line.debit)} {line.debit === "0" ? "Cr" : "Dr"}</span>
                    </li>)}
                  </ul>
                )}
              </details>
            ))}
          </div>
        </>}
    </section>
  );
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

export function AccountingReports({ ledgers, ledgerId, onLedgerChange }: {
  ledgers: LedgerOption[]; ledgerId: string; onLedgerChange: (ledgerId: string) => void;
}) {
  const [date, setDate] = useState(getTodayBS);
  const [report, setReport] = useState<"books" | StatementView>("books");
  const choices = { books: "Day Book & Ledger", ...statementTitles };
  return (
    <div className="space-y-4">
      <div className="card space-y-3 p-4 sm:p-5">
        <div>
          <h2 className="text-lg font-bold text-primary">Accounting Reports</h2>
        </div>
        <nav aria-label="Accounting report" className="flex flex-wrap gap-2">
          {(Object.keys(choices) as (keyof typeof choices)[]).map(id => (
            <button type="button" key={id} aria-pressed={report === id} onClick={() => setReport(id)}
              className={report === id ? "btn-primary text-sm" : "btn-outline text-sm"}>{choices[id]}</button>
          ))}
        </nav>
        {report === "books" && <div className="flex flex-wrap items-end gap-2">
          <button type="button" aria-label="Previous day" className="btn-outline min-h-9" onClick={() => setDate(getPreviousDayBS(date))}><ChevronLeft size={16} /></button>
          <BSDatePicker label="Report date (BS)" value={date} onChange={setDate} />
          <button type="button" aria-label="Next day" className="btn-outline min-h-9" onClick={() => setDate(getNextDayBS(date))}><ChevronRight size={16} /></button>
          <button type="button" className="btn-outline text-sm" onClick={() => setDate(getTodayBS())}>Today</button>
        </div>}
      </div>
      {report === "books" ? <>
        <DayBook date={date} />
        <LedgerStatement date={date} ledgers={ledgers} ledgerId={ledgerId} onLedgerChange={onLedgerChange} />
      </> : <FinancialStatements view={report} />}
    </div>
  );
}
