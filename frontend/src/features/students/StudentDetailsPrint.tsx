"use client";
import { useEffect, useRef, useState } from "react";
import { Printer, X } from "lucide-react";
import { api, getErrorMessage } from "@/lib/api";
import { getTodayBS } from "@/lib/bsDate";
import { buildStudentDetailsHtml, type PrintableSchool, type PrintableStudent } from "./studentDetailsPrintHtml";

export function StudentDetailsPrint({studentId}:{studentId:string}) {
  const [open,setOpen]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState("");
  const [data,setData]=useState<{student:PrintableStudent;school:PrintableSchool}|null>(null),[includeMedical,setIncludeMedical]=useState(true),[loaded,setLoaded]=useState(false);
  const frame=useRef<HTMLIFrameElement>(null),dialog=useRef<HTMLDialogElement>(null);
  const request=useRef(0);
  useEffect(()=>()=>{request.current++;},[]);
  useEffect(()=>{if(open&&!dialog.current?.open)dialog.current?.showModal();},[open]);
  async function show(){const version=++request.current;setOpen(true);setBusy(true);setError("");setData(null);setLoaded(false);setIncludeMedical(true);try{const [student,school]=await Promise.all([api.get<PrintableStudent>(`/students/${studentId}`),api.get<PrintableSchool>("/school")]);if(request.current===version)setData({student,school});}catch(e){if(request.current===version)setError(getErrorMessage(e));}finally{if(request.current===version)setBusy(false);}}
  function close(){request.current++;setOpen(false);setData(null);setLoaded(false);dialog.current?.close();}
  const html=data?buildStudentDetailsHtml(data.student,data.school,getTodayBS(),includeMedical):"";
  function print(){if(!loaded||!frame.current?.contentWindow)return;try{frame.current.contentWindow.focus();frame.current.contentWindow.print();}catch{setError("Could not open the print dialog. Try again.");}}
  return <><button type="button" className="btn-outline text-xs" onClick={()=>void show()}><Printer size={15}/> Print Details</button>{open&&<dialog ref={dialog} aria-label="Print student details" onCancel={e=>{e.preventDefault();close();}} className="fixed inset-0 m-auto max-h-[94vh] w-[calc(100%-24px)] max-w-[820px] rounded-xl border border-slate-200 bg-white p-0 shadow-xl backdrop:bg-slate-950/50">
    <div className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white p-4"><div><h2 className="font-semibold text-primary">Student details · A4</h2><p className="text-xs text-slate-600">Confidential school record. Review before printing.</p></div><div className="flex items-center gap-3"><label className="flex items-center gap-1.5 text-sm"><input type="checkbox" checked={includeMedical} onChange={e=>{setLoaded(false);setIncludeMedical(e.target.checked)}}/> Include medical information</label><button type="button" disabled={!loaded||busy} onClick={print} className="btn-primary"><Printer size={16}/> Print</button><button type="button" className="btn-ghost" aria-label="Close print preview" onClick={close}><X size={18}/></button></div></div>
    {busy&&<p className="p-6 text-sm text-slate-600">Loading student details…</p>}{error&&<p role="alert" className="p-4 text-red-700">{error} <button className="underline" onClick={()=>void show()}>Retry</button></p>}{data&&<iframe key={html} ref={frame} title="Student details print preview" sandbox="allow-same-origin allow-modals" srcDoc={html} className="block w-full bg-white" style={{height:"min(76vh,850px)"}} onLoad={()=>setLoaded(true)}/>}
  </dialog>}</>;
}
