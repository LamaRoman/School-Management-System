"use client";
import { useState } from "react";
import useSWRInfinite from "swr/infinite";
import { api } from "@/lib/api";
import { formatFeeAmount } from "@/lib/feeAmounts";
import type { ParentFeeNotice } from "@/features/parentPortal/types";
type Row=ParentFeeNotice & { recipient:string; sender:string };
type Page={rows:Row[];next:string|null};
export default function SentFeeNotices({year}:{year:string}) {
  const [open,setOpen]=useState("");
  const {data,error,size,setSize,isValidating,mutate}=useSWRInfinite<Page>(
    (i,prev:Page|null)=>i&&!prev?.next?null:"/parent-portal/management/fee-notices?academicYearId="+encodeURIComponent(year)+(prev?.next?"&before="+encodeURIComponent(prev.next):""),
    p=>api.get<Page>(p));
  const rows=data?.flatMap(p=>p.rows)??[];
  return <div className="space-y-3">
    <div className="card p-4"><h2 className="font-semibold">Sent to parents</h2><p className="text-sm text-slate-600">Notices delivered in the parent portal. Amounts are what was sent, not the current fee balance. Paper printing is separate.</p></div>
    {error?<div role="alert" className="card p-4">Could not load sent history. <button className="underline" onClick={()=>void mutate()}>Retry</button></div>:!data?<p>Loading sent history…</p>:!rows.length?<p className="card p-4">No fee notices sent this academic year.</p>:rows.map(n=><article key={n.id} className="card p-4">
      <div className="flex flex-wrap items-center justify-between gap-3"><div><p className="font-semibold">{n.snapshot.student.name} · {n.snapshot.student.className} {n.snapshot.student.section}</p><p className="text-sm text-slate-600">To {n.recipient} · {n.snapshot.month} {n.snapshot.yearBS}</p><p className="text-sm text-slate-600">Sent {new Date(n.sentAt).toLocaleString("en-GB",{timeZone:"Asia/Kathmandu"})} · {n.sender}</p></div>
      <div><p className="font-semibold">Rs {formatFeeAmount(n.snapshot.amount)}</p>{n.snapshot.dueDate&&<p className="text-sm text-slate-600">Due {n.snapshot.dueDate} BS</p>}<button className="text-teal-700 underline text-sm" onClick={()=>setOpen(open===n.id?"":n.id)}>{open===n.id?"Hide details":"View sent notice"}</button></div></div>
      {open===n.id&&<div className="mt-3 border-t pt-3 text-sm">{n.snapshot.items.map((i,k)=><div className="flex justify-between gap-2 py-1" key={k}><span>{i.category}{i.paidMonth?" · "+i.paidMonth:""}{i.carriedFromMonth?" · carried from "+i.carriedFromMonth:""}</span><span>Rs {formatFeeAmount(i.amount)}</span></div>)}</div>}
    </article>)}
    {data?.at(-1)?.next&&<button className="btn-outline" disabled={isValidating} onClick={()=>void setSize(size+1)}>Load more</button>}
  </div>;
}
