"use client";
import { useEffect, useState } from "react";
import useSWR from "swr";
import { api, getErrorMessage } from "@/lib/api";
import { FileSpreadsheet } from "lucide-react";
import { backupFilename, downloadBackup, pickBackupFile, rememberFile, savedFile, writeBackup, type BackupData, type PickerWindow } from "./yearBackup";

type Year = { id:string; yearBS:string; isActive:boolean };
export default function AcademicYearBackup({schoolId}:{schoolId:string}) {
  const {data:years,error:yearError}=useSWR<Year[]>("/academic-years");
  const [selected,setSelected]=useState("");
  const year=years?.find(y=>y.id===selected) ?? years?.find(y=>y.isActive) ?? years?.[0];
  const key=year ? `${schoolId}:${year.id}` : "";
  const [handle,setHandle]=useState<Awaited<ReturnType<typeof savedFile>>>();
  const [last,setLast]=useState("");
  const [status,setStatus]=useState("");
  const [busy,setBusy]=useState(false);
  const [picker,setPicker]=useState(false);
  useEffect(()=>{
    setPicker(typeof (window as PickerWindow).showSaveFilePicker==="function");
    let active=true;
    setHandle(undefined);setStatus("");setLast("");
    if(key){
      void savedFile(key).then(file=>{if(active)setHandle(file);});
      try {setLast(localStorage.getItem(`zentara-backup-last:${key}`)??"");}catch{}
    }
    return()=>{active=false;};
  },[key]);
  async function backup(choose=false) {
    if(!year||busy)return;
    setBusy(true);setStatus("");
    try {
      let target=handle;
      if(picker) {
        // Picker or permission request must occur directly within this click, before network or generation.
        if(!target||choose) target=await pickBackupFile(backupFilename({schoolId,yearBS:year.yearBS}));
        else if(target.requestPermission && await target.requestPermission({mode:"readwrite"})!=="granted") throw new Error("File permission was not granted. Choose the backup file again.");
        if(!target) throw new Error("Choose a backup file.");
      }
      const data=await api.get<BackupData>(`/accountant-reports/academic-year-backup?academicYearId=${encodeURIComponent(year.id)}`);
      if(data.schoolId!==schoolId||data.academicYearId!==year.id)throw new Error("Backup identity mismatch; no file was changed.");
      if(target && picker){
        await writeBackup(target,data);
        await rememberFile(key,target);
        setHandle(target);
        const now=new Date().toISOString();
        try{localStorage.setItem(`zentara-backup-last:${key}`,now);}catch{}
        setLast(now);setStatus("Workbook updated successfully.");
      }else{
        await downloadBackup(data);
        setStatus("Download started. Replace the previous workbook with this file in your chosen folder; your browser may add a copy number. Completion cannot be confirmed here.");
      }
    }catch(error){
      setStatus(error instanceof DOMException&&error.name==="AbortError"?"Backup cancelled.":getErrorMessage(error,"Backup failed; try again."));
    }finally{setBusy(false);}
  }
  return <section className="card rounded-2xl p-4 sm:p-5">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><h2 className="flex items-center gap-2 text-lg font-bold text-primary"><FileSpreadsheet size={22}/>Daily Excel backup</h2>
      <p className="mt-1 text-sm text-slate-600">Save one confidential workbook per academic year on this computer.</p></div>
      <div className="flex flex-wrap items-center gap-2">
        <select aria-label="Backup academic year" disabled={busy||!year} value={year?.id??""} onChange={e=>setSelected(e.target.value)} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm">{years?.map(y=><option key={y.id} value={y.id}>{y.yearBS} B.S.{y.isActive?" (Current)":""}</option>)}</select>
        <button disabled={busy||!year} type="button" onClick={()=>void backup()} className="rounded-lg bg-teal-700 px-4 py-2 font-semibold text-white disabled:opacity-50">{busy?"Preparing backup…":picker?(handle?"Update workbook":"Create or select workbook"):"Download workbook"}</button>
        {picker&&handle&&<button disabled={busy} type="button" onClick={()=>void backup(true)} className="rounded-lg border border-teal-700 px-3 py-2 text-sm font-semibold text-teal-700">Choose another file</button>}
      </div>
    </div>
    <p className="mt-2 text-xs text-slate-600">{handle&&picker?handle.name:picker?"The selected workbook will be reused for this school and year.":"Your browser cannot update local files directly. Download, then replace the previous file manually."} {last&&`Last successful local update: ${new Date(last).toLocaleString()}.`}</p>
    {yearError&&<p role="alert" className="mt-2 text-sm text-red-700">Could not load academic years.</p>}
    {status&&<p role="status" className="mt-2 text-sm text-slate-800">{status}</p>}
  </section>;
}
