import { useState } from "react";
import useSWR from "swr";
import Link from "next/link";
import { formatFeeAmount } from "@/lib/feeAmounts";
import { escapePrintText } from "@/lib/feePrintUtils";
import { getTodayBS, formatBSDateLong, getPreviousDayBS, getNextDayBS, isFutureBS, isTodayBS } from "@/lib/bsDate";
import { ChevronLeft, ChevronRight, Printer } from "lucide-react";

interface CashBookCorrection {
  id: string; receiptNumber: string; studentName: string; category: string;
  paidMonth: string | null; paymentMethod: string | null; amount: number;
}

interface DailyCashBookData {
  receipts: {
    receiptNumber: string;
    studentName: string;
    className: string;
    section: string;
    paymentMethod: string | null;
    total: number;
  }[];
  corrections: CashBookCorrection[];
  categorySummary: { name: string; amount: number }[];
  grossTotal: number;
  refunds?: {id:string;kind?:string;reference:string;studentName:string;reason:string;paymentMethod:string;amount:number}[];
  refundTotal?:number;
  grandTotal: number;
  totalReceipts: number;
  school?: string;
}

export function DailyCashBook({ onBack }: { onBack: () => void }) {
  const [date, setDate] = useState(getTodayBS);
  const { data, isLoading: loading, mutate: reload } = useSWR<DailyCashBookData>(
    `/accountant-reports/daily-cashbook?date=${encodeURIComponent(date)}&allYears=true`
  );

  const corrections: CashBookCorrection[] = data?.corrections ?? [];
  const refunds=data?.refunds??[];

  const handlePrint = () => {
    if (!data) return;
    const win = window.open("", "_blank");
    if (!win) return;
    win.document.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>Cash Book — ${date}</title>
    <style>body{font-family:-apple-system,sans-serif;font-size:12px;max-width:700px;margin:0 auto;padding:20px}
    h1{font-size:16px;text-align:center;margin-bottom:2px} h2{font-size:13px;text-align:center;color:#555;margin-bottom:4px}
    .date{text-align:center;font-size:11px;color:#888;margin-bottom:16px}
    table{width:100%;border-collapse:collapse;margin-bottom:16px} th,td{border:1px solid #ddd;padding:5px 8px;font-size:11px}
    th{background:#f5f5f5;font-weight:600;text-align:left} .text-right{text-align:right} .bold{font-weight:700}
    .summary{display:flex;justify-content:space-between;margin-top:24px} .sig{text-align:center;min-width:120px}
    .sig-line{border-top:1px solid #555;margin-top:40px;padding-top:4px;font-size:10px}
    @page{size:A4;margin:15mm}</style></head><body>
    <h1>${data?.school || "School"}</h1><h2>Daily Cash Book</h2>
    <div class="date">${formatBSDateLong(date)}</div>
    <table><thead><tr><th>SN</th><th>Receipt</th><th>Student</th><th>Class</th><th>Method</th><th class="text-right">Amount</th></tr></thead>
    <tbody>${data?.receipts?.map((r, i) => `<tr><td>${i + 1}</td><td>${escapePrintText(r.receiptNumber)}</td><td>${escapePrintText(r.studentName)}</td><td>${escapePrintText(r.className)} ${escapePrintText(r.section)}</td><td>${escapePrintText(r.paymentMethod || "Cash")}</td><td class="text-right">Rs ${formatFeeAmount(r.total)}</td></tr>`).join("") || ""}</tbody>
    <tfoot><tr class="bold"><td colspan="5" class="text-right">${corrections.length||refunds.length ? "Receipts total" : "Grand Total"}</td><td class="text-right">Rs ${formatFeeAmount(corrections.length||refunds.length ? data.grossTotal : data.grandTotal)}</td></tr></tfoot></table>
    ${corrections.length ? `<p class="bold">Corrections</p>
    <table><thead><tr><th>Receipt</th><th>Student</th><th>Fee</th><th>Method</th><th class="text-right">Amount reversed</th></tr></thead>
    <tbody>${corrections.map(c => `<tr><td>${escapePrintText(c.receiptNumber)}</td><td>${escapePrintText(c.studentName)}</td><td>${escapePrintText(c.category)} ${escapePrintText(c.paidMonth)}</td><td>${escapePrintText(c.paymentMethod || "Cash")}</td><td class="text-right">Rs ${formatFeeAmount(c.amount)}</td></tr>`).join("")}</tbody>
    </table>` : ""}
    ${refunds.length ? `<p class="bold">Student stock refunds</p><table><thead><tr><th>Voucher</th><th>Student</th><th>Reason</th><th>Method</th><th>Refund</th></tr></thead><tbody>${refunds.map(r=>`<tr><td>${escapePrintText(r.reference)}</td><td>${escapePrintText(r.studentName)}</td><td>${escapePrintText(r.reason)}</td><td>${escapePrintText(r.paymentMethod)}</td><td>Rs ${formatFeeAmount(r.amount)}</td></tr>`).join("")}</tbody></table>`: ""}
    ${corrections.length||refunds.length?`<p class="bold text-right">Net collected: Rs ${formatFeeAmount(data.grandTotal)}</p>`:""}
    <p class="bold">Summary by Category:</p>
    <table><tbody>${data?.categorySummary?.map((c) => `<tr><td>${escapePrintText(c.name)}</td><td class="text-right">Rs ${formatFeeAmount(c.amount)}</td></tr>`).join("") || ""}</tbody></table>
    <div class="summary"><div class="sig"><div class="sig-line">Prepared By</div></div><div class="sig"><div class="sig-line">Accountant</div></div><div class="sig"><div class="sig-line">Principal</div></div></div>
    </body></html>`);
    win.document.close();
    win.onload = () => win.print();
  };

  const isNextDisabled = isTodayBS(date) || isFutureBS(date);

  return (
    <div>
      <div className="flex items-center justify-between mb-4">
        <button onClick={onBack} className="text-sm text-primary hover:underline">← Back to Fee Reports</button>
        <div className="flex flex-wrap gap-2">
          <Link href="/accountant/receipts" className="btn-outline text-xs">Receipts</Link>
          {data && (data.receipts?.length > 0 || corrections.length > 0 || refunds.length>0) && <button onClick={handlePrint} className="btn-outline text-xs"><Printer size={14} /> Print Cash Book</button>}
        </div>
      </div>
      <h1 className="text-2xl font-display font-bold text-primary mb-4">Daily Cash Book</h1>

      <div className="card p-3 mb-4">
        <div className="flex items-center justify-between">
          <button onClick={() => setDate(getPreviousDayBS(date))} className="p-2 hover:bg-gray-100 rounded-lg"><ChevronLeft size={20} /></button>
          <div className="text-center">
            <p className="font-semibold text-primary text-lg">{formatBSDateLong(date)}</p>
            {isTodayBS(date) && <span className="text-[10px] px-2 py-0.5 bg-primary/10 text-primary rounded-full">Today</span>}
          </div>
          <button onClick={() => { const next = getNextDayBS(date); if (!isFutureBS(next)) setDate(next); }} disabled={isNextDisabled} className={`p-2 rounded-lg ${isNextDisabled ? "opacity-30" : "hover:bg-gray-100"}`}><ChevronRight size={20} /></button>
        </div>
      </div>

      {loading && <div className="card p-8 text-center text-gray-400 animate-pulse">Loading...</div>}

      {!loading && !data && <div role="alert" className="card p-4 text-sm text-red-700">The daily cash book could not be loaded. <button onClick={() => void reload()} className="underline">Retry</button></div>}

      {!loading && data && (
        <>
          <div className="flex gap-4 mb-4">
            <div className="card p-3 flex-1 text-center"><p className="text-2xl font-bold text-emerald-600">Rs {formatFeeAmount(data.grandTotal ?? 0)}</p><p className="text-xs text-gray-500">{corrections.length||refunds.length ? "Net Collected" : "Total Collected"}</p></div>
            <div className="card p-3 flex-1 text-center"><p className="text-2xl font-bold text-primary">{data.totalReceipts}</p><p className="text-xs text-gray-500">Receipts</p></div>
          </div>

          {data.receipts?.length > 0 ? (
            <div className="card overflow-hidden mb-4">
              <table className="w-full text-sm">
                <thead><tr className="table-header"><th className="text-left px-4 py-2">SN</th><th className="text-left px-4 py-2">Receipt</th><th className="text-left px-4 py-2">Student</th><th className="text-left px-4 py-2">Class</th><th className="text-left px-4 py-2">Method</th><th className="text-right px-4 py-2">Amount</th></tr></thead>
                <tbody>{data.receipts.map((r, i) => (
                  <tr key={i} className="border-t border-gray-100 hover:bg-surface">
                    <td className="px-4 py-2 text-gray-400">{i + 1}</td>
                    <td className="px-4 py-2 text-xs text-gray-500">{r.receiptNumber}</td>
                    <td className="px-4 py-2 font-medium text-primary">{r.studentName}</td>
                    <td className="px-4 py-2 text-gray-600">{r.className} {r.section}</td>
                    <td className="px-4 py-2"><span className="text-xs px-2 py-0.5 bg-gray-100 rounded">{r.paymentMethod || "Cash"}</span></td>
                    <td className="px-4 py-2 text-right font-semibold">Rs {formatFeeAmount(r.total)}</td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          ) : (
            <div className="card p-8 text-center text-gray-400">No receipts issued on this date.</div>
          )}

          {corrections.length > 0 && (
            <div className="card p-4 mb-4">
              <h3 className="text-sm font-semibold text-primary mb-2">Corrections</h3>
              <ul className="divide-y divide-gray-100 text-sm">
                {corrections.map(c => <li key={c.id} className="flex justify-between gap-3 py-2">
                  <span>{c.receiptNumber} · {c.studentName} · {c.category}{c.paidMonth && ` (${c.paidMonth})`}</span>
                  <span className="whitespace-nowrap font-semibold text-red-700">−Rs {formatFeeAmount(c.amount)}</span>
                </li>)}
              </ul>
            </div>
          )}

          {refunds.length>0&&<div className="card p-4 mb-4"><h3 className="text-sm font-semibold text-primary mb-2">Student stock refunds</h3><ul className="divide-y text-sm">{refunds.map(r=><li key={r.id} className="flex justify-between gap-3 py-2"><span>{r.reference} · {r.studentName} · {r.paymentMethod}{r.kind==="REFUND_REVERSAL"?" · Correction":""}<span className="block text-xs text-slate-600">{r.reason}</span></span><strong className={r.amount<0?"text-emerald-700":"text-red-700"}>{r.amount<0?"+":"−"}Rs {formatFeeAmount(Math.abs(r.amount))}</strong></li>)}</ul></div>}
          {data.categorySummary?.length > 0 && (
            <div className="card p-4">
              <h3 className="text-sm font-semibold text-primary mb-2">Summary by Category</h3>
              {data.categorySummary.map((c) => (
                <div key={c.name} className="flex justify-between py-1 border-b border-gray-100 text-sm">
                  <span className="text-gray-600">{c.name}</span>
                  <span className="font-semibold">Rs {formatFeeAmount(c.amount)}</span>
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}
