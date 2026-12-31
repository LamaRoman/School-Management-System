"use client";
import { useRef, useState, type FormEvent } from "react";
import { Mail } from "lucide-react";
import { api, getErrorMessage } from "@/lib/api";
import { formatFeeAmount } from "@/lib/feeAmounts";

type Target = {kind:"RECEIPT";receiptNumber:string}|{kind:"NOTICE";studentId:string;academicYearId:string;month:string;dueDate?:string};
type History = {id:string;status:string;recipient:string;actor:string;title:string;reference:string;amount:number;createdAt:string;completedAt?:string|null;student?:string;className?:string;document?:Preview["document"]};
type Preview = {
  document:{title:string;reference:string;school:{name:string};student:{name:string;className:string;section:string};date:string;period?:string;dueDate?:string;lines:{category:string;amount:number;month?:string;correction?:boolean}[];total:number;totalLabel:string;note:string;brand:{website:string;phone:string|null}};
  fingerprint:string;recipients:{id:string;email:string;relationship:string|null;recordedContact?:true}[];suggestedRecipientId?:string|null;canSend:boolean;eligible:boolean;configured:boolean;history:History[];
};
const money = (amount:number) => "Rs " + formatFeeAmount(amount);
const statusLabel = (status:string) => ({ACCEPTED:"Accepted by email provider",REJECTED:"Not sent",UNKNOWN:"Delivery uncertain — check inbox before retrying",PENDING:"Send pending — check inbox before retrying"}[status]??status);
const dateTime = (iso:string) => new Intl.DateTimeFormat("en-NP",{dateStyle:"medium",timeStyle:"medium",timeZone:"Asia/Kathmandu"}).format(new Date(iso))+" Nepal time";

export function FeeEmailDialog({target,label="Email receipt"}:{target:Target;label?:string}){
  const dialog=useRef<HTMLDialogElement>(null);
  const busy=useRef(false);
  const [preview,setPreview]=useState<Preview|null>(null);
  const [loading,setLoading]=useState(false);
  const [saving,setSaving]=useState(false);
  const [recipientId,setRecipientId]=useState("");
  const [confirmedContact,setConfirmedContact]=useState(false);
  const [error,setError]=useState("");
  const [result,setResult]=useState("");
  const [requestKey,setRequestKey]=useState("");
  const [completed,setCompleted]=useState(false);
  const selected=preview?.recipients.find(r=>r.id===recipientId);
  const load=async()=>{
    setLoading(true);setError("");
    try{
      const query=new URLSearchParams();
      Object.entries(target).forEach(([k,v])=>{if(v)query.set(k,v)});
      const data=await api.get<Preview>("/fees/document-email?"+query);
      setPreview(data);
      setConfirmedContact(false);
      setRecipientId(current=>data.recipients.some(r=>r.id===current)?current:data.suggestedRecipientId??(data.recipients.length===1?data.recipients[0].id:""));
    }catch(e){setPreview(null);setError(getErrorMessage(e,"Could not load the document."))}
    finally{setLoading(false)}
  };
  const open=()=>{
    if(busy.current)return;
    setPreview(null);setResult("");setCompleted(false);setRecipientId("");setConfirmedContact(false);setRequestKey(crypto.randomUUID());
    dialog.current?.showModal();void load();
  };
  const submit=async(e:FormEvent)=>{
    e.preventDefault();
    if(!preview?.canSend||!selected||busy.current||completed||(selected.recordedContact&&!confirmedContact))return;
    busy.current=true;setSaving(true);setError("");
    try{
      const response=await api.post<{status:string;replayed:boolean}>("/fees/document-email",{target,guardianId:selected.id,recipient:selected.email,confirmRecordedContact:selected.recordedContact?confirmedContact:undefined,fingerprint:preview.fingerprint,requestKey});
      setResult(statusLabel(response.status)+(response.replayed?" (existing request; no duplicate sent).":"."));
      setCompleted(response.status!=="REJECTED");
      if(response.status==="REJECTED")setRequestKey(crypto.randomUUID());
      await load();
    }catch(e){
      setError(getErrorMessage(e,"Email not confirmed. Check history before retrying."));
      await load();
    }finally{busy.current=false;setSaving(false)}
  };
  return <>
    <button type="button" className="btn-outline text-xs" onClick={open}><Mail size={15}/>{label}</button>
    <dialog ref={dialog} className="m-auto max-h-[90vh] w-[calc(100%-2rem)] max-w-xl overflow-y-auto rounded-xl bg-white p-5 text-slate-800 shadow-xl backdrop:bg-slate-900/40 print:hidden" aria-label={label} onCancel={e=>{if(busy.current)e.preventDefault()}}>
      <form onSubmit={submit}>
        <div className="flex items-center justify-between gap-2"><h2 className="text-lg font-bold text-primary">{label}</h2><button type="button" className="btn-ghost text-xs" disabled={saving} onClick={()=>dialog.current?.close()}>Close</button></div>
        <p className="mt-1 text-sm text-slate-600">Email is optional and sent only when you confirm below. Nothing is sent automatically.</p>
        {loading&&<p role="status" className="mt-4 text-sm">Loading document…</p>}
        {error&&<p role="alert" className="mt-3 text-sm text-red-700">{error}</p>}
        {result&&<p role="status" className="mt-3 rounded-lg bg-teal-50 p-3 text-sm font-semibold text-teal-800">{result}</p>}
        {preview&&<>
          <div className="mt-4 rounded-xl border border-slate-200 p-4">
            <p className="font-bold text-primary">{preview.document.school.name}</p>
            <p className="mt-1 text-sm font-semibold">{preview.document.title} · {preview.document.reference}</p>
            {target.kind==="NOTICE"?<div className="mt-2 rounded-lg border-l-4 border-teal-700 bg-teal-50 p-3"><div className="text-xs font-medium uppercase tracking-wide text-slate-600">Student</div><p className="text-lg font-bold text-primary break-words">{preview.document.student.name}</p><p className="text-sm text-slate-600">{preview.document.student.className} · Section {preview.document.student.section}</p></div>:<p className="text-sm text-slate-600">{preview.document.student.name} · {preview.document.student.className} {preview.document.student.section}</p>}
            {preview.document.dueDate&&<p className="text-xs">Due: {preview.document.dueDate}</p>}
            <div className="my-3 overflow-x-auto rounded-lg border border-slate-200">
              <table className="w-full table-fixed text-left text-xs sm:text-sm" aria-label="Fee particulars">
                <thead className="bg-slate-100 text-xs font-semibold text-slate-700">
                  <tr><th scope="col" className="w-[56%] px-2 py-2.5 sm:w-[46%] sm:px-3">Particulars</th><th scope="col" className="hidden w-[24%] px-2 py-2.5 sm:table-cell">Fee month</th><th scope="col" className="w-[44%] px-2 py-2.5 text-right sm:w-[30%] sm:px-3">Amount</th></tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {preview.document.lines.map((l,i)=><tr key={i}><td className="px-2 py-2.5 font-medium break-words sm:px-3">{l.category}{l.month&&<span className="block text-xs font-normal text-slate-600 sm:hidden">{l.month}</span>}{l.correction&&<span className="block text-xs font-normal text-amber-800">Reversed</span>}</td><td className="hidden px-2 py-2.5 text-slate-600 break-words sm:table-cell">{l.month||"—"}</td><td className="px-2 py-2.5 text-right tabular-nums whitespace-nowrap sm:px-3">{money(l.amount)}</td></tr>)}
                </tbody>
                <tfoot className="border-t border-teal-100 bg-teal-50 font-bold text-primary">
                  <tr><th scope="row" className="px-2 py-3 sm:hidden">{preview.document.totalLabel}</th><th scope="row" colSpan={2} className="hidden px-3 py-3 sm:table-cell">{preview.document.totalLabel}</th><td className="px-2 py-3 text-right tabular-nums whitespace-nowrap sm:px-3">{money(preview.document.total)}</td></tr>
                </tfoot>
              </table>
            </div>
            <p className="mt-2 text-xs text-slate-600">{preview.document.note}</p>
            <div className="mt-3 border-t pt-3 text-center text-xs text-slate-600">Powered by <span className="font-serif text-base font-bold text-primary">Zentara <span lang="ne" className="text-red-700">शिक्षा</span></span><br/>{preview.document.brand.website.replace("https://","")}{preview.document.brand.phone&&" · "+preview.document.brand.phone}</div>
          </div>
          {preview.canSend? <label className="mt-4 block text-sm font-semibold">Email recipient
            <select className="input mt-1 w-full" required value={recipientId} disabled={saving||completed} onChange={e=>{setRecipientId(e.target.value);setConfirmedContact(false);setRequestKey(crypto.randomUUID())}}><option value="">Select parent email or linked guardian</option>{preview.recipients.map(r=><option key={r.id} value={r.id}>{r.email}{r.recordedContact?" · Saved student contact":r.relationship?" · "+r.relationship:""}</option>)}</select>
            {!preview.recipients.length&&<span className="block mt-2 text-xs text-slate-600">No parent email is saved and no active guardian is linked. Update the student profile or Parent Portal first.</span>}
          </label>:<p className="mt-4 text-sm text-slate-600">{!preview.eligible?"This document is not eligible for email.":!preview.configured?"Email delivery is not configured.":"Email history is read-only for this account."}</p>}
          {preview.canSend&&selected?.recordedContact&&<label className="mt-3 flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900"><input type="checkbox" className="mt-1" required checked={confirmedContact} disabled={saving||completed} onChange={e=>setConfirmedContact(e.target.checked)}/> I have verified this saved parent email is the intended recipient. This does not create a parent account.</label>}
          <details className="mt-4" open={preview.history.length>0}>
            <summary className="cursor-pointer text-sm font-semibold">Email history ({preview.history.length})</summary>
            {preview.history.length===0?<p className="mt-2 text-xs text-slate-600">No emails recorded.</p>:<ul className="mt-2 space-y-2 text-xs">{preview.history.map(h=><li key={h.id} className="rounded border bg-slate-50 p-3 break-words"><p className="font-semibold">{statusLabel(h.status)} · {money(h.amount)}</p><p>{h.recipient}</p><p>{h.student} {h.className} · {h.title} {h.reference}</p><p>By {h.actor} · {dateTime(h.createdAt)}</p>{h.completedAt&&<p>Outcome recorded: {dateTime(h.completedAt)}</p>}{h.document&&<details className="mt-1"><summary className="cursor-pointer">View sent details</summary><ul className="mt-1">{h.document.lines.map((l,i)=><li key={i}>{l.category}{l.month&&" ("+l.month+")"} · {money(l.amount)}</li>)}</ul><p>{h.document.totalLabel}: {money(h.document.total)}</p></details>}</li>)}</ul>}
          </details>
          {preview.canSend&&<div className="mt-5 flex justify-end"><button type="submit" className="btn-primary text-sm" disabled={saving||loading||!selected||completed||(selected.recordedContact&&!confirmedContact)}>{saving?"Sending…":"Confirm and send email"}</button></div>}
        </>}
      </form>
    </dialog>
  </>;
}
