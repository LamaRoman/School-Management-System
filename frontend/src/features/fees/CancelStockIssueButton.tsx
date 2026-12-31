"use client";

import { useRef,useState,type FormEvent } from "react";
import { Trash2 } from "lucide-react";
import { api,getErrorMessage } from "@/lib/api";
import { formatFeeAmount } from "@/lib/feeAmounts";
import toast from "react-hot-toast";

type Line={id:string;item:{name:string};quantity:string;returns:{quantity:string}[];studentCharge?:{feeCategoryId:string;amount:string;paid:string}};
type Document={id:string;journal:{fiscalRef:string};lines:Line[]};
type Target={documentId:string;lineId:string;itemName:string;quantity:string;amount:string;reference:string};

export function CancelStockIssueButton({studentId,academicYearId,categoryId,label,disabled,onChange}:{
  studentId:string;academicYearId:string;categoryId:string;label:string;disabled:boolean;onChange:()=>Promise<unknown>;
}) {
  const dialog=useRef<HTMLDialogElement>(null);
  const pending=useRef(false);
  const version=useRef(0);
  const key=useRef<{signature:string,key:string}|null>(null);
  const [target,setTarget]=useState<Target|null>(null);
  const [reason,setReason]=useState("");
  const [loading,setLoading]=useState(false);
  const [saving,setSaving]=useState(false);
  const [confirmed,setConfirmed]=useState(false);
  const [error,setError]=useState("");

  async function open() {
    const current=++version.current;
    setTarget(null);setReason("");setConfirmed(false);setError("");setLoading(true);key.current=null;
    dialog.current?.showModal();
    try {
      const query=new URLSearchParams({studentId,academicYearId,feeCategoryId:categoryId});
      const result=await api.get<{documents:Document[]}>("/inventory/student-issues?"+query);
      if(version.current!==current)return;
      const matches=result.documents.flatMap(d=>d.lines.filter(l=>l.studentCharge?.feeCategoryId===categoryId).map(line=>({d,line})));
      if(matches.length!==1)throw new Error("This charge has no unique stock issue. Ask the school administrator to reconcile it before cancelling.");
      const {d,line}=matches[0],charge=line.studentCharge!;
      const quantity=(Math.round(Number(line.quantity)*1000)-line.returns.reduce((sum,r)=>sum+Math.round(Number(r.quantity)*1000),0))/1000;
      if(!Number.isFinite(quantity)||quantity<=0||Number(charge.paid)!==0||Number(charge.amount)<=0)throw new Error("This issue has already been returned or paid. Use the regular stock return workflow.");
      setTarget({documentId:d.id,lineId:line.id,itemName:line.item.name,quantity:String(quantity),amount:charge.amount,reference:d.journal.fiscalRef});
    }catch(e){if(version.current===current)setError(getErrorMessage(e,"Could not find the stock issue."))}
    finally{if(version.current===current)setLoading(false)}
  }

  function close(){if(pending.current)return;version.current++;dialog.current?.close();setTarget(null);setConfirmed(false)}

  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(!target||!reason.trim()||!confirmed||pending.current||disabled)return;
    pending.current=true;setSaving(true);setError("");
    const payload={studentId,academicYearId,reason:reason.trim(),unpaidOnly:true,lines:[{originalLineId:target.lineId,quantity:target.quantity}]};
    const signature=JSON.stringify(payload);
    if(key.current?.signature!==signature)key.current={signature,key:crypto.randomUUID()};
    try{
      await api.post("/inventory/student-issues/"+encodeURIComponent(target.documentId)+"/returns",{...payload,requestKey:key.current.key});
      key.current=null;dialog.current?.close();setTarget(null);
      await onChange();
      toast.success("Issuance cancelled. Stock restored and outstanding charge removed.");
    }catch(e){setError(getErrorMessage(e,"Could not cancel the issuance."))}
    finally{pending.current=false;setSaving(false)}
  }

  return <>
    <button type="button" aria-label={"Cancel issuance: "+label} title="Cancel unpaid issuance / return item" disabled={disabled} onClick={()=>void open()} className="flex shrink-0 items-center justify-center self-stretch px-3 text-red-700 hover:bg-red-50 disabled:opacity-40"><Trash2 size={16}/></button>
    <dialog ref={dialog} className="m-auto w-[calc(100%-2rem)] max-w-lg rounded-xl bg-white p-5 text-slate-800 shadow-xl backdrop:bg-slate-900/40" aria-label="Cancel stock issuance" onCancel={e=>{e.preventDefault();close()}}>
      <form onSubmit={submit}>
        <h3 className="text-lg font-bold text-primary">Cancel stock issuance</h3>
        <p className="mt-2 text-sm text-slate-600">Use this only if the stock was issued by mistake or the items have been physically returned. It records a stock return and reverses the unpaid charge; it does not erase accounting history.</p>
        {loading&&<p role="status" className="mt-4 text-sm">Finding original stock issue…</p>}
        {error&&<p role="alert" className="mt-3 rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
        {target&&<>
          <div className="mt-4 rounded-lg bg-teal-50 p-3 text-sm"><p className="font-semibold">{target.itemName} × {target.quantity}</p><p className="text-xs text-slate-600">{target.reference}</p><p className="mt-2 font-semibold">Remove outstanding charge: Rs {formatFeeAmount(Number(target.amount))}</p></div>
          <label className="mt-4 block text-sm font-semibold">Reason<input required maxLength={250} className="input mt-1 w-full" value={reason} disabled={saving} onChange={e=>setReason(e.target.value)}/></label>
          <label className="mt-4 flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900"><input type="checkbox" required checked={confirmed} disabled={saving} onChange={e=>setConfirmed(e.target.checked)}/> I confirm the items were returned or never handed out, so they can be restored to stock.</label>
        </>}
        <div className="mt-5 flex justify-end gap-2"><button type="button" className="btn-outline text-sm" disabled={saving} onClick={close}>Close</button>{target&&<button type="submit" className="btn-primary text-sm" disabled={saving||disabled||!confirmed||!reason.trim()}>{saving?"Recording…":"Cancel issuance"}</button>}</div>
      </form>
    </dialog>
  </>;
}
