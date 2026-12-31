"use client";

import { useRef,useState } from "react";
import { Download, MessageCircle, Share2 } from "lucide-react";
import { api,getErrorMessage } from "@/lib/api";
import { useAuth } from "@/hooks/useAuth";
import { useSchoolSubscription } from "@/hooks/useSchoolSubscription";
import { canWrite } from "@/features/subscriptions/subscriptionTypes";
import { formatFeeAmount } from "@/lib/feeAmounts";
import type { ClientFeeDocument } from "./feeDocumentPdf";

type Target = {kind:"RECEIPT";receiptNumber:string}|{kind:"NOTICE";studentId:string;academicYearId:string;month:string;dueDate?:string};
type Contact = {id:string;name:string;relationship:string;number:string};
type Document = ClientFeeDocument;
type Preview = {document:Document;eligible:boolean;contacts:Contact[]};

function buildMessage(doc:Document,contact:Contact) {
  return [
    "Dear "+contact.name+",",doc.school.name,doc.title,
    "Student: "+doc.student.name,
    "Class: "+doc.student.className+" · "+doc.student.section,
    "Reference: "+doc.reference,
    "Date (BS): "+doc.date,
    doc.dueDate?"Due date (BS): "+doc.dueDate:"",
    doc.totalLabel+": Rs "+formatFeeAmount(doc.total),
    doc.note,
  ].filter(Boolean).join("\n");
}

export function FeeWhatsAppDialog({target}:{target:Target}) {
  const {user}=useAuth();
  const {data:subscription}=useSchoolSubscription();
  const dialog=useRef<HTMLDialogElement>(null);
  const request=useRef(0);
  const [preview,setPreview]=useState<Preview|null>(null);
  const [loading,setLoading]=useState(false);
  const [error,setError]=useState("");
  const [contactId,setContactId]=useState("");
  const [confirmed,setConfirmed]=useState(false);
  const [pdf,setPdf]=useState<File|null>(null);
  const [pdfBusy,setPdfBusy]=useState(false);
  const [pdfError,setPdfError]=useState("");
  const selected=preview?.contacts.find(c=>c.id===contactId);
  const message=preview&&selected?buildMessage(preview.document,selected):"";
  // The link is only available after deliberate, explicit recipient verification.
  // Opening WhatsApp does not attest that the user has sent the message.
  const validNumber=selected&&/^[1-9]\d{7,14}$/.test(selected.number);
  const url=preview?.eligible&&confirmed&&validNumber?("https://wa.me/"+selected.number+"?text="+encodeURIComponent(message)):"";
  const allowed=user?.role==="ACCOUNTANT"&&user.emailVerified===true&&canWrite(subscription,"ACCOUNTANT")&&canWrite(subscription,"PARENT_PORTAL");
  const makePdf=async(doc:Document,version:number)=>{
    setPdfBusy(true);setPdfError("");
    try {
      const {createFeeDocumentPdf}=await import("./feeDocumentPdf");
      const file=await createFeeDocumentPdf(doc);
      if(version===request.current)setPdf(file);
    }catch(e){if(version===request.current)setPdfError(getErrorMessage(e,"Could not generate PDF in this browser."))}
    finally{if(version===request.current)setPdfBusy(false)}
  };
  const downloadPdf=()=>{
    if(!pdf||!confirmed)return;
    const objectUrl=URL.createObjectURL(pdf),a=document.createElement("a");
    a.href=objectUrl;a.download=pdf.name;document.body.append(a);a.click();a.remove();
    setTimeout(()=>URL.revokeObjectURL(objectUrl),30000);
  };
  const canSharePdf=!!pdf&&typeof navigator!=="undefined"&&typeof navigator.canShare==="function"&&navigator.canShare({files:[pdf]});
  const sharePdf=async()=>{
    if(!pdf||!confirmed||!canSharePdf)return;
    try{await navigator.share({files:[pdf],title:preview?.document.title})}
    catch(e){if(!(e instanceof DOMException&&e.name==="AbortError"))setPdfError("Sharing is unavailable. Download the PDF and attach it in WhatsApp.")}
  };
  const load=async()=>{
    const version=++request.current;
    setPreview(null);setPdf(null);setPdfError("");setPdfBusy(false);setLoading(true);setError("");setContactId("");setConfirmed(false);
    try {
      const params=new URLSearchParams();
      Object.entries(target).forEach(([k,v])=>{if(v)params.set(k,v)});
      const data=await api.get<Preview>("/fees/document-whatsapp?"+params);
      if(version!==request.current)return;
      setPreview(data);
      if(data.contacts.length===1)setContactId(data.contacts[0].id);
      if(data.eligible&&data.contacts.length)void makePdf(data.document,version);
    } catch(e) {
      if(version===request.current)setError(getErrorMessage(e,"Could not prepare WhatsApp message."));
    } finally { if(version===request.current)setLoading(false); }
  };
  const close=()=>{request.current++;setPreview(null);setPdf(null);setConfirmed(false);dialog.current?.close()};
  if (!allowed) return null;
  return <>
    <button type="button" className="btn-outline text-xs" onClick={()=>{dialog.current?.showModal();void load()}}><MessageCircle size={15}/> WhatsApp</button>
    <dialog ref={dialog} className="m-auto max-h-[90vh] w-[calc(100%-2rem)] max-w-xl overflow-y-auto rounded-xl bg-white p-5 text-slate-800 shadow-xl backdrop:bg-slate-900/40 print:hidden" aria-label="Prepare WhatsApp message" onCancel={e=>{e.preventDefault();close()}}>
      <div className="flex items-center justify-between gap-2"><h2 className="text-lg font-bold text-primary">WhatsApp {target.kind==="NOTICE"?"fee notice":"receipt"}</h2><button type="button" className="btn-ghost text-xs" onClick={close}>Close</button></div>
      <p className="mt-2 text-sm text-slate-600">Choose the saved parent contact. Review the message and PDF, then send them yourself in WhatsApp. Nothing is sent automatically.</p>
      {loading&&<p role="status" className="mt-4 text-sm">Loading current fee details…</p>}
      {error&&<p role="alert" className="mt-3 text-sm text-red-700">{error} <button type="button" className="underline" onClick={()=>void load()}>Retry</button></p>}
      {preview&&!preview.eligible&&<p className="mt-4 text-sm text-slate-600">This fee document is not eligible to share.</p>}
      {preview?.eligible&&<>
        {!preview.contacts.length?<p className="mt-4 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">No valid parent mobile number is available. Update the student’s guardian, father or mother contact in the profile.</p>:<>
          <label className="mt-4 block text-sm font-semibold">Parent or guardian
            <select className="input mt-1 w-full" value={contactId} onChange={e=>{setContactId(e.target.value);setConfirmed(false)}}><option value="">Choose a parent or guardian</option>{preview.contacts.map(c=><option key={c.id} value={c.id}>{c.name} · {c.relationship} · +{c.number}</option>)}</select>
          </label>
          {selected&&<>
            <h3 className="mt-4 text-sm font-semibold text-primary">Message preview</h3>
            <pre className="mt-2 whitespace-pre-wrap break-words rounded-xl border border-slate-200 bg-teal-50/60 p-4 font-sans text-sm leading-relaxed">{message}</pre>
            <label className="mt-4 flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900"><input type="checkbox" checked={confirmed} className="mt-1" onChange={e=>setConfirmed(e.target.checked)}/> I have verified that +{selected.number} belongs to the intended parent or guardian.</label>
          </>}
          {selected&&<div className="mt-4 rounded-lg border border-slate-200 p-3 text-sm">
            <p className="font-semibold text-primary">PDF document</p><p className="mt-1 text-xs text-slate-600">Generated only on this device. Download it, open the confirmed parent’s WhatsApp chat, and attach the PDF. {canSharePdf?"Or use Share PDF and choose WhatsApp and the correct parent.":""}</p>
            {pdfError&&<p role="alert" className="mt-2 text-xs text-red-700">{pdfError} {!pdf&&<button type="button" className="underline" disabled={pdfBusy} onClick={()=>void makePdf(preview.document,request.current)}>Retry</button>}</p>}
            <div className="mt-3 flex flex-wrap gap-2"><button type="button" className="btn-outline text-sm" disabled={!pdf||!confirmed||pdfBusy} onClick={downloadPdf}><Download size={16}/> {pdfBusy?"Preparing PDF…":"Download PDF"}</button>{canSharePdf&&<button type="button" className="btn-outline text-sm" disabled={!confirmed} onClick={()=>void sharePdf()}><Share2 size={16}/> Share PDF</button>}</div>
          </div>}
          <div className="mt-5 flex justify-end">{url?<a href={url} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer" className="btn-primary text-sm"><MessageCircle size={16}/> Open WhatsApp</a>:<button disabled type="button" className="btn-primary text-sm"><MessageCircle size={16}/> Open WhatsApp</button>}</div>
        </>}
      </>}
    </dialog>
  </>;
}
