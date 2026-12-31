"use client";
import { useRef, useState, type FormEvent } from "react";
import useSWR from "swr";
import toast from "react-hot-toast";
import { api } from "@/lib/api";
import { formatFeeAmount } from "@/lib/feeAmounts";
import { formatBSDateLong } from "@/lib/bsDate";
import type { StudentCredit } from "./feeTypes";

type Account = {id:string;name:string;group:string;balance:string};
const money=(v:string|number)=>"Rs "+formatFeeAmount(Number(v));
const kindNames:Record<string,string>={RETURN:"Stock returned",APPLICATION:"Credit applied",REFUND:"Money refunded",APPLICATION_REVERSAL:"Credit application reversed",REFUND_REVERSAL:"Refund corrected"};

export function StudentCreditCard({credit,studentId,academicYearId,canRefund,disabled,onChange}:{
  credit:StudentCredit;studentId:string;academicYearId:string;canRefund:boolean;disabled:boolean;onChange:()=>Promise<unknown>;
}){
  const [open,setOpen]=useState(false);
  const [correcting,setCorrecting]=useState<string|null>(null);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const pending=useRef(false);
  const request=useRef<{signature:string;key:string}|null>(null);
  const accounts=useSWR<Account[]>(open?"/accounting/ledgers":null);
  const balance=Number(credit.balance);
  async function refund(e:FormEvent<HTMLFormElement>){
    e.preventDefault();if(!canRefund||disabled||pending.current)return;
    const f=new FormData(e.currentTarget);
    const payload={studentId,academicYearId,amount:String(f.get("amount")),ledgerId:String(f.get("account")),reason:String(f.get("reason")).trim()};
    if(!/^\d+(?:\.\d{1,2})?$/.test(payload.amount)||Number(payload.amount)<=0||Number(payload.amount)>balance||!payload.reason)return setError("Enter an amount within the available credit and the reason.");
    const signature=JSON.stringify(payload);if(request.current?.signature!==signature)request.current={signature,key:crypto.randomUUID()};
    pending.current=true;setBusy(true);setError("");
    try{
      const result=await api.post<{reference:string;balance:string}>("/fees/student-credit/refund",{...payload,requestKey:request.current.key});
      request.current=null;toast.success("Refund recorded · "+result.reference);setOpen(false);
      await Promise.allSettled([accounts.mutate(),onChange()]);
    }catch(err){setError(err instanceof Error?err.message:"Refund failed.");}
    finally{pending.current=false;setBusy(false);}
  }
  async function correct(e:FormEvent<HTMLFormElement>){
    e.preventDefault();if(!canRefund||disabled||pending.current||!correcting)return;
    const reason=String(new FormData(e.currentTarget).get("reason")??"").trim();if(!reason)return;
    pending.current=true;setBusy(true);setError("");
    try{const result=await api.post<{reference:string}>("/fees/student-credit/refunds/"+encodeURIComponent(correcting)+"/correct",{reason});
      toast.success("Refund corrected · "+result.reference);setCorrecting(null);await onChange();}
    catch(err){setError(err instanceof Error?err.message:"Unable to correct refund.");}finally{pending.current=false;setBusy(false);}
  }
  const reversed=new Set(credit.history.flatMap(e=>e.reversesRefundId?[e.reversesRefundId]:[]));
  if(!balance&&!credit.history.length)return null;
  return <section className="card p-4 mb-4">
    <div className="flex items-center justify-between gap-3 flex-wrap"><div><h3 className="font-semibold text-primary">Student refund credit</h3><p className="text-xs text-slate-600">Separate from advance fees. Apply to any eligible fee or refund the balance.</p></div><div className="text-right"><strong className="text-lg text-teal-700">{money(balance)}</strong><p className="text-xs text-slate-600">Available credit</p></div></div>
    {canRefund&&balance>0&&<button type="button" className="btn-outline mt-3 text-sm" disabled={disabled||busy} onClick={()=>setOpen(!open)}>{open?"Close refund":"Record refund"}</button>}
    {open&&<form className="mt-3 border-t pt-3 space-y-3" onSubmit={refund}>
      <p className="text-xs text-slate-600">Record only money actually returned to the student/guardian. This creates a payment voucher and reduces the available credit.</p>
      <div className="grid sm:grid-cols-3 gap-2">
        <label className="label">Refund from<select name="account" required className="input mt-1 w-full" disabled={busy}><option value="">Choose cash or bank</option>{(accounts.data??[]).filter(a=>["CASH_IN_HAND","BANK_ACCOUNTS"].includes(a.group)).map(a=><option value={a.id} key={a.id}>{a.name} · {money(a.balance)}</option>)}</select></label>
        <label className="label">Refund amount<input name="amount" type="number" step="0.01" required min="0.01" max={balance} defaultValue={balance.toFixed(2)} className="input mt-1 w-full" disabled={busy}/></label>
        <label className="label">Reason<input name="reason" required maxLength={250} className="input mt-1 w-full" disabled={busy}/></label>
      </div>{accounts.error&&<p role="alert" className="text-sm text-red-700">Unable to load cash accounts.</p>}
      {error&&<p role="alert" className="text-sm text-red-700">{error}</p>}
      <button className="btn-primary text-sm" disabled={busy||disabled||!accounts.data}>Confirm refund paid</button>
    </form>}
    <details className="mt-3 border-t pt-3"><summary className="cursor-pointer text-sm font-semibold">Credit history ({credit.history.length})</summary>
      <div className="mt-2 divide-y">{credit.history.map(row=><div key={row.id} className="flex items-start justify-between gap-2 py-2 text-sm"><div><strong>{kindNames[row.kind]??row.kind}</strong>{row.kind==="REFUND"&&reversed.has(row.id)&&<span className="ml-2 text-xs text-slate-500">Corrected</span>}<p className="text-xs text-slate-600">{row.journal.fiscalRef} · {formatBSDateLong(row.journal.postingDate)} · {new Intl.DateTimeFormat("en-NP",{timeStyle:"short",timeZone:"Asia/Kathmandu"}).format(new Date(row.journal.createdAt))} · {row.journal.createdBy.email}</p><p className="text-xs text-slate-600">{row.reason}{row.refundMethod?" · "+row.refundMethod:""}{row.journal.feeReceiptNumber?" · "+row.journal.feeReceiptNumber:""}</p></div><div className="text-right"><strong className={Number(row.amount)>0?"text-teal-700":"text-slate-800"}>{Number(row.amount)>0?"+":"−"}{money(Math.abs(Number(row.amount)))}</strong>{canRefund&&row.kind==="REFUND"&&!reversed.has(row.id)&&<button type="button" className="block ml-auto text-xs text-red-700 underline mt-1" disabled={disabled||busy} onClick={()=>{setCorrecting(row.id);setError("");}}>Correct refund</button>}</div></div>)}</div>
    {correcting&&<form className="mt-3 border rounded-lg p-3 space-y-2" onSubmit={correct}>
      <strong className="text-sm">Correct an erroneous refund</strong><p className="text-xs text-slate-600">Only record this when the refund was entered incorrectly and the money was not actually paid. It reverses the book entry and restores the credit without deleting the original voucher.</p>
      <label className="label">Correction reason<input required name="reason" maxLength={250} className="input mt-1 w-full" disabled={busy}/></label>
      {error&&<p role="alert" className="text-sm text-red-700">{error}</p>}
      <div className="flex gap-2"><button className="btn-primary text-sm" disabled={busy||disabled}>Confirm correction</button><button type="button" className="btn-outline text-sm" disabled={busy} onClick={()=>setCorrecting(null)}>Cancel</button></div>
    </form>}
    </details>
  </section>;
}
