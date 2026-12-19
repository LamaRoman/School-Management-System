"use client";

import { useState } from "react";
import Link from "next/link";
import useSWR from "swr";
import { formatBSDateLong } from "@/lib/bsDate";
import { formatMoney, signedMoney } from "../presentation";

interface ClearingDetails {
  total: string;
  otherEntries: string;
  pages: number;
  rows: {
    receiptNumber: string;
    paidMonth: string | null;
    yearBS: string;
    student: string;
    receivedFrom: string | null;
    paymentDate: string;
    paymentMethod: string | null;
    amount: string;
    advance: boolean;
  }[];
}

const methods: Record<string, string> = { CASH: "Cash", BANK: "Bank transfer", ONLINE: "Digital", CHEQUE: "Cheque" };

export function FeeClearingDetails({ date }: { date: string }) {
  const [page, setPage] = useState(1);
  const result = useSWR<ClearingDetails>(`/accounting/fee-clearing?${new URLSearchParams({ date, page: String(page) })}`);
  const data = result.data;

  return (
    <section aria-labelledby="fees-in-clearing" className="space-y-3 rounded-lg border border-slate-200 p-3 sm:p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 id="fees-in-clearing" className="font-semibold text-primary">Fees in Clearing</h3>
        {data && <p className="text-sm text-slate-600">Linked fee receipts <strong className="ml-1 text-primary">{formatMoney(data.total)}</strong></p>}
      </div>
      {result.error ? <p role="alert" className="text-sm text-red-700">
        Could not load fees in Clearing. <button type="button" className="underline" onClick={() => void result.mutate()}>Retry</button>
      </p> : !data ? <p role="status" className="text-sm text-slate-600">Loading fees in Clearing…</p> : <>
        {data.rows.length ? <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs text-slate-700">
              <tr>{["Student", "Received from", "Fee month", "Receipt", "Paid on", "Still in Clearing"].map(label =>
                <th key={label} scope="col" className="whitespace-nowrap px-3 py-2 last:text-right">{label}</th>,
              )}</tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.rows.map((row, index) => (
                <tr key={`${row.receiptNumber}-${row.yearBS}-${row.paidMonth}-${index}`}>
                  <td className="whitespace-nowrap px-3 py-2.5 font-medium">{row.student}</td>
                  <td className="whitespace-nowrap px-3 py-2.5">{row.receivedFrom || <span className="text-slate-500">Not recorded</span>}</td>
                  <td className="whitespace-nowrap px-3 py-2.5">
                    {row.paidMonth ? `${row.paidMonth} ${row.yearBS}` : `Annual or one-time · ${row.yearBS}`}
                    {row.advance && <span className="block text-xs text-slate-600">Paid in advance</span>}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5">
                    <Link href={`/accountant/receipts?receipt=${encodeURIComponent(row.receiptNumber)}`} className="font-medium text-blue-700 hover:underline">{row.receiptNumber}</Link>
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5">
                    {formatBSDateLong(row.paymentDate)}
                    <span className="block text-xs text-slate-600">{row.paymentMethod ? methods[row.paymentMethod.toUpperCase()] ?? row.paymentMethod : "Cash"}</span>
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5 text-right font-semibold tabular-nums">{formatMoney(row.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div> : <p className="text-sm text-slate-600">No linked fee receipts in Clearing as of this date.</p>}
        {data.otherEntries !== "0.00" && <p className="text-sm text-slate-600">Other entries in the Clearing balance {signedMoney(data.otherEntries)}</p>}
        {(page > 1 || data.pages > 1) && <div className="flex items-center justify-end gap-3 text-sm">
          <button type="button" className="btn-outline text-xs" disabled={page === 1} onClick={() => setPage(page - 1)}>Previous</button>
          <span>Page {page} of {Math.max(page, data.pages)}</span>
          <button type="button" className="btn-outline text-xs" disabled={page >= data.pages} onClick={() => setPage(page + 1)}>Next</button>
        </div>}
      </>}
    </section>
  );
}
