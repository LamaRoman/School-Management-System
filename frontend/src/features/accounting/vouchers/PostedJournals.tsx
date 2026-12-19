import { useState } from "react";
import useSWR from "swr";
import { formatBSDateLong } from "@/lib/bsDate";
import { voucherReference, voucherTypes } from "../presentation";
import { FeeReceiptParties } from "../FeeReceiptParties";
import type { Journal } from "./JournalLines";
import { JournalLines } from "./JournalLines";

export function PostedJournals() {
  const [history, setHistory] = useState<number[]>([]);
  const before = history.at(-1);
  const result = useSWR<{ journals: Journal[]; nextBefore: number | null }>(`/accounting/journals${before ? `?before=${before}` : ""}`);
  return (
    <section className="card space-y-4 p-4 sm:p-5">
      <h2 className="text-lg font-bold text-primary">Posted Journals</h2>
      {result.error && <p role="alert" className="text-sm text-red-700">Could not load journals. <button onClick={() => void result.mutate()} className="underline">Retry</button></p>}
      {result.isLoading && <p role="status" className="text-sm text-slate-600">Loading journals…</p>}
      {result.data?.journals.length === 0 && <p className="text-sm text-slate-600">No vouchers posted yet.</p>}
      {result.data?.journals.map(journal => (
        <details key={journal.id} className="rounded-xl border border-slate-200 p-4">
          <summary className="cursor-pointer text-sm font-semibold text-primary">
            {voucherReference(journal)} · {voucherTypes[journal.kind].label} · {formatBSDateLong(journal.postingDate)} · {journal.feeTiming === "ADVANCE" ? "Advance fee payment" : journal.feeTiming === "MIXED" ? "School fees · includes advance" : journal.feeReceiptNumber ? "School fees" : journal.narration}
            {journal.receiptParties && <span className="mt-1 block pl-4"><FeeReceiptParties parties={journal.receiptParties} /></span>}
          </summary>
          <p className="my-2 text-xs text-slate-600">Posted by {journal.createdBy.email}</p>
          <JournalLines lines={journal.lines} />
        </details>
      ))}
      {(history.length > 0 || result.data?.nextBefore) && <div className="flex justify-end gap-2">
        <button className="btn-outline text-sm" disabled={!history.length} onClick={() => setHistory(history.slice(0, -1))}>Newer</button>
        <button className="btn-outline text-sm" disabled={!result.data?.nextBefore} onClick={() => {
          if (result.data?.nextBefore) setHistory([...history, result.data.nextBefore]);
        }}>Older</button>
      </div>}
    </section>
  );
}
