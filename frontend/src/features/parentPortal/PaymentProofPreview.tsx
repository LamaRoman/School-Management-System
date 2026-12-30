"use client";
import {useEffect,useRef,useState} from "react";
import {X,ZoomIn,ZoomOut} from "lucide-react";
export default function PaymentProofPreview({image,onClose}:{image:string;onClose:()=>void}) {
  const dialog=useRef<HTMLDialogElement>(null);
  const [zoom,setZoom]=useState(100);
  useEffect(()=>{dialog.current?.showModal();},[]);
  return <dialog ref={dialog} aria-labelledby="proof-preview-heading" onCancel={e=>{e.preventDefault();onClose()}} onClick={e=>{if(e.target===dialog.current)onClose()}} className="fixed inset-0 m-auto max-h-[92vh] w-[min(94vw,960px)] max-w-none overflow-hidden rounded-2xl border border-slate-200 bg-white p-0 shadow-2xl backdrop:bg-slate-950/65">
    <header className="flex flex-wrap items-center justify-between gap-2 border-b p-3 sm:p-4">
      <h2 id="proof-preview-heading" className="font-semibold text-slate-900">Payment receipt preview</h2>
      <div className="flex items-center gap-2">
        <button className="btn-outline" aria-label="Zoom out" disabled={zoom<=100} onClick={()=>setZoom(z=>Math.max(100,z-25))}><ZoomOut size={17}/></button>
        <button className="btn-outline" aria-label="Reset zoom" onClick={()=>setZoom(100)}>{zoom}%</button>
        <button className="btn-outline" aria-label="Zoom in" disabled={zoom>=300} onClick={()=>setZoom(z=>Math.min(300,z+25))}><ZoomIn size={17}/></button>
        <button autoFocus className="btn-ghost" aria-label="Close receipt preview" onClick={onClose}><X size={22}/></button>
      </div>
    </header>
    <div className="max-h-[72vh] overflow-auto bg-slate-100 p-3 sm:p-5">
      <img src={image} alt="Enlarged private payment proof" className="mx-auto block max-w-none object-contain" style={{width:zoom+"%",minHeight:0}}/>
    </div>
    <p className="border-t p-3 text-xs text-slate-600">Verify this evidence against the actual bank deposit before approving payment.</p>
  </dialog>;
}
