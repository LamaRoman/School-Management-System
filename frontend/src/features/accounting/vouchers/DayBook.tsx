"use client";

import { Fragment, useState } from "react";
import { ChevronDown, ChevronRight, Search } from "lucide-react";
import useSWR from "swr";
import BSDatePicker from "@/components/ui/BSDatePicker";
import { formatBSDateLong, getTodayBS } from "@/lib/bsDate";
import { formatMoney, signedMoney, voucherReference, voucherTypes, type VoucherKind } from "../presentation";
import { FeeReceiptParties } from "../FeeReceiptParties";
import { JournalLines, type Journal } from "./JournalLines";

type Filter = {from:string;to:string;kind:VoucherKind|"";search:string};
type Cursor = {beforeDate:string;beforeNumber:number};
type BookVoucher = Journal & {
  fiscalRef?:string|null; amount:string; party:string|null;
  items:{item:{name:string;unit:string|null};quantity:string;unitPrice:string;amount:string;vatAmount?:string}[];
};
type BookData = {
  vouchers:BookVoucher[];next:Cursor|null;
  totals:{purchases:string;purchaseReturns:string;netPurchases:string;sales:string;salesReturns:string;netSales:string};
};
function monthFilter():Filter {
  const today=getTodayBS();
  return {from:today.slice(0,7)+"/01",to:today,kind:"",search:""};
}
function particular(voucher:BookVoucher) {
  return voucher.feeTiming==="ADVANCE"?"Advance fee payment":voucher.feeTiming==="MIXED"?"School fees · includes advance":voucher.feeReceiptNumber?"School fees":voucher.narration;
}

export function DayBook() {
  const [draft,setDraft]=useState<Filter>(monthFilter);
  const [filter,setFilter]=useState<Filter>(monthFilter);
  const [history,setHistory]=useState<Cursor[]>([]);
  const [open,setOpen]=useState("");
  const cursor=history.at(-1);
  const query=new URLSearchParams({from:filter.from,to:filter.to,...(filter.kind?{kind:filter.kind}:{}),...(filter.search?{search:filter.search}:{}),...(cursor?{beforeDate:cursor.beforeDate,beforeNumber:String(cursor.beforeNumber)}:{})});
  const result=useSWR<BookData>("/accounting/day-book/register?"+query.toString());
  const valid=Boolean(draft.from&&draft.to&&draft.from<=draft.to);
  function apply(next:Filter) {
    if(!next.from||!next.to||next.from>next.to)return;
    const clean={...next,search:next.search.trim()};
    setDraft(clean);setFilter(clean);setHistory([]);setOpen("");
  }
  const entries=result.data?.vouchers??[],totals=result.data?.totals;
  const toggleVoucher=(id:string)=>setOpen(current=>current===id?"":id);

  return <div className="space-y-4">
    <header className="flex flex-wrap items-end justify-between gap-3">
      <div><h2 className="text-2xl font-bold tracking-tight text-slate-900">Day Book</h2><p className="mt-1 text-sm text-slate-600">All posted vouchers in one place, by posting date.</p></div>
      <div className="flex gap-2"><button className="btn-outline text-sm" onClick={()=>{const today=getTodayBS();apply({...draft,from:today,to:today});}}>Today</button><button className="btn-outline text-sm" onClick={()=>{const today=getTodayBS();apply({...draft,from:today.slice(0,7)+"/01",to:today});}}>This month</button></div>
    </header>
    <form className="card grid items-end gap-3 p-4 sm:grid-cols-2 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.5fr)_auto]" onSubmit={e=>{e.preventDefault();apply(draft);}}>
      <BSDatePicker label="From (BS)" value={draft.from} onChange={from=>setDraft({...draft,from})}/>
      <BSDatePicker label="To (BS)" value={draft.to} onChange={to=>setDraft({...draft,to})}/>
      <label className="label">Voucher type<select className="input mt-1 w-full" value={draft.kind} onChange={e=>setDraft({...draft,kind:e.target.value as Filter["kind"]})}><option value="">All vouchers</option>{(Object.keys(voucherTypes) as VoucherKind[]).map(k=><option key={k} value={k}>{voucherTypes[k].label}</option>)}</select></label>
      <label className="label">Search<div className="relative mt-1"><Search size={17} className="absolute left-3 top-3 text-slate-500"/><input aria-label="Search vouchers" className="input w-full !pl-9" placeholder="Reference, narration or ledger" maxLength={120} value={draft.search} onChange={e=>setDraft({...draft,search:e.target.value})}/></div></label>
      <button className="btn-primary" disabled={!valid}>Apply filters</button>
      {!valid&&<p role="alert" className="text-sm text-red-700 sm:col-span-2">Choose a valid range with the start date on or before the end date.</p>}
    </form>
    <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-slate-600">
      <span>{formatBSDateLong(filter.from)} – {formatBSDateLong(filter.to)} · {filter.kind?voucherTypes[filter.kind].label:"All vouchers"}</span>
      {(filter.kind||filter.search)&&<button className="underline text-teal-700" onClick={()=>apply({...filter,kind:"",search:""})}>Clear type and search</button>}
    </div>
    {result.error?<div role="alert" className="card p-4 text-red-700">Could not load the Day Book. <button className="underline" onClick={()=>void result.mutate()}>Retry</button></div>
      :result.isLoading?<p className="card p-4 text-slate-600" role="status">Loading Day Book…</p>
      :!entries.length?<p className="card p-5 text-slate-600">No matching vouchers for these filters.</p>
      :<section className="card overflow-hidden">
        <div className="relative min-w-0 overflow-x-auto">
          <table className="block w-full text-left text-sm sm:table">
            <thead className="hidden bg-slate-50 text-slate-700 sm:table-header-group"><tr><th className="whitespace-nowrap px-4 py-3">Date (BS)</th><th className="whitespace-nowrap px-4 py-3">Voucher</th><th className="px-4 py-3">Particulars</th><th className="whitespace-nowrap px-4 py-3 text-right">Amount</th><th className="pr-4 py-3"><span className="sr-only">Details</span></th></tr></thead>
            <tbody className="block divide-y divide-slate-200 sm:table-row-group">
              {entries.map(v=><Fragment key={v.id}><tr onClick={()=>toggleVoucher(v.id)} className="grid cursor-pointer grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 p-3 hover:bg-teal-50/60 sm:table-row sm:p-0">
                <td className="col-start-1 row-start-1 text-xs text-slate-600 sm:table-cell sm:whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">{formatBSDateLong(v.postingDate)}</td>
                <td className="col-start-1 row-start-2 min-w-0 break-words py-1 sm:table-cell sm:whitespace-nowrap sm:px-4 sm:py-3"><button className="font-semibold text-teal-800 hover:underline" aria-expanded={open===v.id} onClick={e=>{e.stopPropagation();toggleVoucher(v.id);}}>{voucherReference(v)}</button><p className="mt-1 text-xs text-slate-600">{voucherTypes[v.kind].label}</p></td>
                <td className="col-span-2 col-start-1 row-start-3 min-w-0 break-words text-slate-700 sm:table-cell sm:min-w-40 sm:px-4 sm:py-3">{particular(v)}{v.party&&<p className="mt-1 text-xs text-slate-600">{v.party}</p>}</td>
                <td className="col-start-2 row-start-1 whitespace-nowrap text-right font-semibold tabular-nums text-slate-900 sm:table-cell sm:px-4 sm:py-3">{formatMoney(v.amount)}</td>
                <td className="col-start-2 row-start-2 justify-self-end sm:table-cell sm:py-3 sm:pr-4"><button className="rounded-lg p-2 text-teal-800 hover:bg-teal-100" aria-label={open===v.id?"Close voucher "+voucherReference(v):"View voucher "+voucherReference(v)} aria-expanded={open===v.id} onClick={e=>{e.stopPropagation();toggleVoucher(v.id);}}>{open===v.id?<ChevronDown size={18}/>:<ChevronRight size={18}/>}</button></td>
              </tr>{open===v.id&&<tr className="block sm:table-row"><td colSpan={5} className="block min-w-0 bg-slate-50 p-3 sm:table-cell sm:p-5"><div className="space-y-4">
                <div className="flex flex-wrap gap-3 text-sm text-slate-600"><span>{v.narration.startsWith("Automatically recognize school fees · ")?"Automatically posted · source receipt recorded by ":"Posted by "}<strong className="text-slate-800">{v.createdBy.email}</strong></span>{v.receiptParties&&<FeeReceiptParties parties={v.receiptParties}/>}</div>
                {v.items.length>0&&<div className="overflow-x-auto rounded-lg bg-white p-3"><h3 className="mb-1 text-sm font-semibold">Stock items</h3><table className="w-full text-sm"><thead><tr className="text-left text-xs text-slate-600"><th className="py-2">Item</th><th className="px-2">Quantity</th><th className="px-2">Unit price</th><th className="text-right">Amount before VAT</th><th className="text-right">VAT</th></tr></thead><tbody className="divide-y divide-slate-100">{v.items.map((i,k)=><tr key={k}><td className="py-1.5">{i.item.name}</td><td className="px-2 whitespace-nowrap">{i.quantity} {i.item.unit}</td><td className="px-2 whitespace-nowrap">{formatMoney(i.unitPrice)}</td><td className="text-right whitespace-nowrap">{formatMoney(i.amount)}</td><td className="text-right whitespace-nowrap">{formatMoney(i.vatAmount??"0")}</td></tr>)}</tbody></table></div>}
                <div className="rounded-lg bg-white p-3"><h3 className="font-semibold">Ledger postings</h3><JournalLines lines={v.lines}/></div>
              </div></td></tr>}</Fragment>)}
            </tbody>
          </table>
        </div>
        {(history.length>0||result.data?.next)&&<div className="flex items-center justify-between gap-2 border-t p-3 text-sm"><span className="text-slate-600">Page {history.length+1}</span><div className="flex gap-2"><button className="btn-outline" disabled={!history.length} onClick={()=>{setHistory(history.slice(0,-1));setOpen("");}}>Newer</button><button className="btn-outline" disabled={!result.data?.next} onClick={()=>{if(result.data?.next){setHistory([...history,result.data.next]);setOpen("");}}}>Older</button></div></div>}
      </section>}
    {totals&&<details className="card p-4"><summary className="cursor-pointer font-semibold text-slate-700">Purchase and sales summary for selected filters</summary><div className="mt-3 grid gap-3 sm:grid-cols-2">{[
      {label:"Purchases",gross:totals.purchases,returned:totals.purchaseReturns,net:totals.netPurchases},
      {label:"Sales",gross:totals.sales,returned:totals.salesReturns,net:totals.netSales},
    ].map(r=><dl key={r.label} className="grid grid-cols-2 gap-y-2 rounded-lg border p-3 text-sm"><dt>{r.label}</dt><dd className="text-right">{formatMoney(r.gross)}</dd><dt>Returns</dt><dd className="text-right">{formatMoney(r.returned)}</dd><dt className="font-semibold">Net {r.label.toLowerCase()}</dt><dd className="text-right font-semibold">{signedMoney(r.net)}</dd></dl>)}</div><p className="mt-2 text-xs text-slate-500">Trade document totals, not total cash collection.</p></details>}
  </div>;
}
