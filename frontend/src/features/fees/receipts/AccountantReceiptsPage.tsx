"use client";

import { formatFeeAmount } from "@/lib/feeAmounts";
import { Suspense, useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { createPortal } from "react-dom";
import useSWR from "swr";
import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight, Printer, Search } from "lucide-react";
import BSDatePicker from "@/components/ui/BSDatePicker";
import { formatBSDateLong, getTodayBS } from "@/lib/bsDate";
import { groupReceipts, type Payment } from "./accountantReceipts";

interface ReceiptDetail {
  printAllowed?: boolean;
  externalReceipt?: string | null;
  receiptNumber: string;
  school: { name?: string; nameNp?: string; address?: string; phone?: string };
  student: { name: string; className: string; section: string; rollNo: number | null };
  paymentDate: string;
  paymentMethod: string | null;
  receivedFrom?: string | null;
  items: { category: string; paidMonth: string | null; amount: number }[];
  totalAmount: number;
  advanceMonths?: string[];
  feeTiming?: "ADVANCE" | "MIXED" | "REGULAR";
  corrections?: { category: string; paidMonth: string | null; amount: number; date: string | null }[];
}

const money = (amount: number) => `Rs ${formatFeeAmount(amount)}`;
const displayDate = (date: string) => formatBSDateLong(date.replaceAll("-", "/"));
function paymentMethod(value: string | null) {
  const names: Record<string, string> = { CASH: "Cash", BANK: "Bank Transfer", ONLINE: "Digital", CHEQUE: "Cheque" };
  return value ? names[value.toUpperCase()] ?? value : "Cash";
}

function ReceiptContents({ receipt }: { receipt: ReceiptDetail }) {
  return (
    <>
      <p className="font-semibold text-primary">{receipt.student.name} · {receipt.student.className} {receipt.student.section}</p>
      <p className="mt-1 text-sm text-slate-600">{displayDate(receipt.paymentDate)} · {paymentMethod(receipt.paymentMethod)}</p>
      {receipt.receivedFrom && <p className="mt-2 text-sm text-slate-700">Received from <strong>{receipt.receivedFrom}</strong></p>}
      {receipt.feeTiming === "ADVANCE" && <p className="mt-2 text-sm font-medium text-primary">Advance fee payment</p>}
      {receipt.feeTiming === "MIXED" && <p className="mt-2 text-sm font-medium text-primary">Includes advance fees</p>}
      <dl className="mt-4 divide-y divide-slate-100 border-y border-slate-100 text-sm">
        {receipt.items.map((item, index) => (
          <div key={index} className="flex justify-between gap-3 py-2.5">
            <dt>{item.category}{item.paidMonth && ` (${item.paidMonth})`}
              {item.paidMonth && receipt.advanceMonths?.includes(item.paidMonth) && <span className="ml-2 text-xs font-medium text-slate-600">Advance</span>}
            </dt><dd>{money(item.amount)}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-3 text-right font-bold text-primary">Total {money(receipt.totalAmount)}</p>
      {!!receipt.corrections?.length && (
        <div className="mt-4 border-t border-slate-200 pt-3 text-sm">
          <p className="font-semibold">{receipt.corrections.length === receipt.items.length ? "Voided receipt" : "Partially corrected receipt"}</p>
          <ul className="mt-1 space-y-1">
            {receipt.corrections.map((entry, index) => (
              <li key={index}>{entry.category}{entry.paidMonth && ` (${entry.paidMonth})`} · {money(entry.amount)} reversed{entry.date && ` on ${displayDate(entry.date)}`}</li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}

function PrintCopy({ receipt }: { receipt: ReceiptDetail }) {
  return createPortal(
    <div id="receipt-print-copy" className="hidden">
      <style>{`
        @media print {
          body:has(> #receipt-print-copy) > :not(#receipt-print-copy) { display: none !important; }
          #receipt-print-copy { display: block !important; max-width: 100mm; margin: 0 auto; color: black; }
          @page { margin: 12mm; }
        }
      `}</style>
      <header className="mb-4 space-y-1 border-b border-slate-300 pb-3 text-center">
        <p className="text-lg font-bold">{receipt.school.name}</p>
        {receipt.school.nameNp && <p>{receipt.school.nameNp}</p>}
        <p className="text-xs">{[receipt.school.address, receipt.school.phone].filter(Boolean).join(" · ")}</p>
        <h1 className="text-sm font-semibold">Fee Receipt {receipt.receiptNumber}</h1>
      </header>
      <ReceiptContents receipt={receipt} />
      <footer className="mt-10 flex justify-between text-xs"><span className="border-t pt-1">Received By</span><span className="border-t pt-1">Accountant</span></footer>
    </div>,
    document.body,
  );
}

function ReceiptPreview({ number, onClose }: { number: string; onClose: () => void }) {
  const { data, error, mutate } = useSWR<ReceiptDetail>(`/fees/receipt/${encodeURIComponent(number)}`);
  const panel = useRef<HTMLElement>(null);
  useEffect(() => { panel.current?.scrollIntoView({ block: "nearest" }); }, [number]);
  return (
    <section ref={panel} className="card p-4 sm:p-6" aria-labelledby="receipt-preview">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <h2 id="receipt-preview" className="text-lg font-bold text-primary">Receipt {number}</h2>
        <div className="flex flex-wrap gap-2">
          {data && data.printAllowed !== false && <button type="button" className="btn-primary text-sm" onClick={() => window.print()}><Printer size={16} /> Print Receipt</button>}
          <button type="button" className="btn-outline text-sm" onClick={onClose}>Close Preview</button>
        </div>
      </div>
      {error && <p role="alert" className="text-sm text-red-700">Could not load this receipt. <button type="button" className="underline" onClick={() => void mutate()}>Retry</button></p>}
      {!data && !error && <p role="status" className="text-sm text-slate-500">Loading receipt…</p>}
      {data && <>
        <ReceiptContents receipt={data} />
        {data.printAllowed === false ? <p className="text-sm">{data.externalReceipt ? "External receipt · " + data.externalReceipt : "Internal record only"}</p> : <PrintCopy receipt={data} />}
      </>}
    </section>
  );
}

function AccountantReceipts({ initialReceipt }: { initialReceipt: string }) {
  const [draft, setDraft] = useState({ search: initialReceipt, date: "" });
  const [filters, setFilters] = useState(draft);
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState(initialReceipt);
  const params = new URLSearchParams({ dashboard: "true", limit: "20", page: String(page) });
  if (filters.search) params.set("search", filters.search.trim());
  if (filters.date) params.set("paymentDate", filters.date);
  const { data, error, mutate } = useSWR<{ payments: Payment[]; hasMore: boolean }>(`/accountant-reports/payment-history?${params}`);
  const receipts = groupReceipts(data?.payments ?? []);

  function toggleReceipt(number: string) {
    setSelected(current => current === number ? "" : number);
  }

  function applyFilters(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPage(1);
    setSelected("");
    setFilters(draft);
  }

  return (
    <main className="mx-auto max-w-[96rem] space-y-4 px-4 py-5 sm:px-6 xl:px-8">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-display text-3xl font-bold tracking-tight text-primary">Receipts</h1>
        <Link href="/accountant/reports?report=daily-cashbook" className="btn-outline text-sm"><CalendarDays size={16} /> Daily Cash Book</Link>
      </header>
      <form className="card flex flex-wrap items-end gap-3 p-4 sm:p-5" onSubmit={applyFilters}>
        <label className="min-w-52 flex-1 text-sm font-medium text-primary">Receipt, external number, fee notice or student
          <input type="search" className="input mt-1 w-full" value={draft.search} onChange={(event) => setDraft({ ...draft, search: event.target.value })} />
        </label>
        <div className="min-w-44">
          <p className="mb-1 text-sm font-medium text-primary">Payment date (BS)</p>
          <BSDatePicker value={draft.date} onChange={(date) => setDraft({ ...draft, date })} placeholder="Any date" />
        </div>
        <button type="button" className="btn-outline text-sm" onClick={() => {
          const today = { ...draft, date: getTodayBS() };
          setDraft(today); setFilters(today); setPage(1); setSelected("");
        }}>Today</button>
        <button type="submit" className="btn-primary text-sm"><Search size={16} /> Search</button>
        {(draft.search || draft.date || filters.search || filters.date) && (
          <button type="button" className="btn-outline text-sm" onClick={() => {
            const empty = { search: "", date: "" };
            setDraft(empty); setFilters(empty); setPage(1); setSelected("");
          }}>Clear</button>
        )}
      </form>

      {selected && <ReceiptPreview key={selected} number={selected} onClose={() => setSelected("")} />}
      <section className="card overflow-hidden" aria-label="Receipt search results">
        {error ? (
          <p role="alert" className="p-5 text-sm text-red-700">Could not load receipts. <button type="button" className="underline" onClick={() => void mutate()}>Retry</button></p>
        ) : !data ? (
          <p role="status" className="p-5 text-sm text-slate-500">Loading receipts…</p>
        ) : receipts.length === 0 ? (
          <p className="p-5 text-sm text-slate-500">No receipts found.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-100 text-left text-xs text-slate-700">
                <tr>{["Receipt No.", "Student", "Class", "Payment Date", "Method", "Amount", "Action"].map((column) => <th key={column} scope="col" className="whitespace-nowrap px-4 py-3">{column}</th>)}</tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {receipts.map((receipt) => (
                  <tr key={receipt.id} onClick={() => toggleReceipt(receipt.receiptNumber)}
                    className={`cursor-pointer hover:bg-teal-50/60 ${selected === receipt.receiptNumber ? "bg-teal-50" : ""}`}>
                    <td className="whitespace-nowrap px-4 py-3 font-semibold text-primary">
                      {receipt.receiptNumber}
                      {receipt.externalReceipt && <span className="block text-xs">External · {receipt.externalReceipt}</span>}
                      {receipt.noticeRefs.map(ref => <span key={ref} className="block text-xs font-normal">{ref}</span>)}
                      {receipt.correctedLines > 0 && <span className="block text-xs font-medium text-amber-800">{receipt.correctedLines === receipt.lineCount ? "Voided" : "Partially corrected"}</span>}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3">{receipt.studentName}</td>
                    <td className="whitespace-nowrap px-4 py-3">{receipt.className} {receipt.section}</td>
                    <td className="whitespace-nowrap px-4 py-3">{displayDate(receipt.paymentDate)}</td>
                    <td className="whitespace-nowrap px-4 py-3">{paymentMethod(receipt.paymentMethod)}</td>
                    <td className="whitespace-nowrap px-4 py-3 font-semibold tabular-nums">{money(receipt.amount)}</td>
                    <td className="px-4 py-3">
                      <button type="button" className="rounded-lg p-2 text-teal-800 hover:bg-teal-100 focus-visible:outline-2 focus-visible:outline-teal-700"
                        aria-label={`${selected === receipt.receiptNumber ? "Close" : "View"} receipt ${receipt.receiptNumber}`}
                        aria-expanded={selected === receipt.receiptNumber}
                        onClick={event => { event.stopPropagation(); toggleReceipt(receipt.receiptNumber); }}>
                        {selected === receipt.receiptNumber ? <ChevronDown size={18} aria-hidden /> : <ChevronRight size={18} aria-hidden />}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {(page > 1 || data?.hasMore) && (
          <div className="flex items-center justify-end gap-3 border-t border-slate-100 px-4 py-3 text-sm">
            <button type="button" className="btn-outline text-xs" onClick={() => { setPage(page - 1); setSelected(""); }} disabled={page === 1}><ChevronLeft size={15} /> Previous</button>
            <span>Page {page}</span>
            <button type="button" className="btn-outline text-xs" onClick={() => { setPage(page + 1); setSelected(""); }} disabled={!data?.hasMore}>Next <ChevronRight size={15} /></button>
          </div>
        )}
      </section>
    </main>
  );
}


function LinkedReceipts() {
  const number = useSearchParams().get("receipt") ?? "";
  return <AccountantReceipts key={number} initialReceipt={number} />;
}

export default function AccountantReceiptsPage() {
  return <Suspense fallback={<p className="p-4 text-sm text-slate-600">Loading receipts…</p>}><LinkedReceipts /></Suspense>;
}
