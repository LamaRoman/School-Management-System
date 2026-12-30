"use client";
import { useState } from "react";
import useSWR from "swr";
import { Search, UserPlus } from "lucide-react";
import DataState from "@/components/ui/DataState";
import type { AcademicYear, Grade } from "@/hooks/useReferenceData";
import StudentPlacementPanel, { type PlacementStudent } from "./StudentPlacementPanel";

type Match = PlacementStudent & { dateOfBirth?: string | null; guardianName?: string | null; classification: "ENROLLED" | "RETURNING" | "COMPLETED_HIGHEST_GRADE" | "GRADUATED" | "INACTIVE" | "UNAVAILABLE"; canReenroll: boolean };
type Application = {id:string;studentName:string;status:"PENDING"|"APPROVED";dateOfBirth?:string|null;guardianName?:string|null;applyingForGrade:{name:string}};
type Results = {students:Match[]; applications:Application[]; hasMore:boolean};
const labels: Record<Match["classification"],string> = { ENROLLED:"Already enrolled", RETURNING:"Returning student", COMPLETED_HIGHEST_GRADE:"Graduated · highest grade completed", GRADUATED:"Graduated", INACTIVE:"Inactive student", UNAVAILABLE:"Placement unavailable" };
export default function AdmissionFinder({grades,activeYear,canPlace,disabled,onNew,onApplication,onEnrollment,onClose}: {grades:Grade[];activeYear:AcademicYear|null;canPlace:boolean;disabled:boolean;onNew:(name:string)=>void;onApplication:(id:string,status:string)=>void;onEnrollment:()=>void|Promise<void>;onClose:()=>void}) {
  const [input,setInput] = useState("");
  const [query,setQuery] = useState("");
  const [selected,setSelected] = useState<Match|null>(null);
  const ready = query.length >= 2 && input.trim() === query;
  const result = useSWR<Results>(ready ? `/admissions/search-students?${new URLSearchParams({search:query})}` : null);
  const matches = result.data;
  const hasMatches = !!(matches?.students.length || matches?.applications.length);
  const busy = disabled || !!selected;
  return <div className="mb-5 space-y-4">
    <section className="card p-5">
      <div className="flex justify-between items-center gap-2"><h2 className="text-lg font-semibold text-primary">Find student</h2><button type="button" className="btn-ghost" disabled={busy} onClick={onClose}>Close</button></div>
      <p className="text-sm text-slate-600 mt-1">Search for an existing student or open application. If you know this is a new student, you can start a new application directly.</p>
      <form className="mt-4 flex flex-wrap gap-2" onSubmit={e=>{e.preventDefault();if(input.trim().length>=2&&!busy){setQuery(input.trim());}}}>
        <input className="input flex-1 min-w-[180px]" aria-label="Search student name" placeholder="Enter student name" value={input} disabled={busy} maxLength={200} onChange={e=>setInput(e.target.value)}/>
        <button className="btn-primary" disabled={busy||input.trim().length<2}><Search size={16}/> Search</button>
      </form>
      {!ready && !selected && <div className="mt-3"><button type="button" className="btn-outline" disabled={busy || !activeYear} onClick={()=>onNew("")}><UserPlus size={16}/> New application</button></div>}
      {activeYear && <p className="mt-3 text-xs text-slate-500">Active academic year {activeYear.yearBS} B.S.</p>}
      {!activeYear && <p className="mt-3 text-sm text-amber-700">Activate an academic year before enrolling students.</p>}
    </section>
    {selected ? <StudentPlacementPanel key={selected.id} mode="returning" grades={grades} activeYear={activeYear} initialStudent={selected} onClose={()=>setSelected(null)} onFinished={async()=>{setSelected(null);await result.mutate();await onEnrollment();}}/> : ready && <section className="card p-5">
      {result.isLoading ? <DataState kind="loading" title="Searching students…"/> : result.error ? <DataState kind="error" title="Could not search students" retry={()=>void result.mutate()}/> : matches && <>
        {matches.students.length > 0 && <div className="divide-y divide-slate-100">{matches.students.map(row=><div key={row.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
          <div className="space-y-1"><p className="font-semibold text-slate-800">{row.name} <span className={`ml-2 rounded-full px-2.5 py-1 text-xs font-medium ${row.classification==="ENROLLED"?"bg-emerald-50 text-emerald-700":row.classification==="RETURNING"?"bg-teal-50 text-teal-800":"bg-slate-100 text-slate-700"}`}>{labels[row.classification]}</span></p>
          <p className="text-sm text-slate-600">{row.section.grade.academicYear.yearBS} B.S. · {row.section.grade.name} {row.section.name} · Roll {row.rollNo??"—"}</p>
          <p className="text-sm text-slate-600">Date of birth: {row.dateOfBirth||"Not recorded"}{row.guardianName ? ` · Guardian: ${row.guardianName}` : ""}</p>
          {row.canReenroll&&row.nextGrade&&<p className="text-sm font-medium text-teal-700">Suggested: {row.nextGrade.name} · {activeYear?.yearBS} B.S.</p>}
          {row.classification==="COMPLETED_HIGHEST_GRADE"&&<p className="text-sm text-slate-600">No higher grade. Repeat only if the student returns to the same grade.</p>}
          {row.classification==="RETURNING"&&!row.canReenroll&&<p className="text-sm text-amber-700">Set up the destination grade first.</p>}
          {row.canReenroll&&!canPlace&&<p className="text-sm text-slate-600">Re-admission is handled by the accountant.</p>}
          {row.classification==="INACTIVE"&&<p className="text-sm text-slate-600">Ask School Admin to review the existing record.</p>}
          </div>{row.canReenroll&&canPlace&&<button className="btn-outline" disabled={busy} onClick={()=>setSelected(row)}>{row.classification==="COMPLETED_HIGHEST_GRADE"?"Repeat grade":"Re-enroll"}</button>}
        </div>)}</div>}
        {matches.applications.length>0&&<div className="divide-y divide-slate-100 mt-2">{matches.applications.map(row=><div key={row.id} className="flex flex-wrap items-center justify-between gap-3 py-3"><div><p className="font-semibold text-slate-800">{row.studentName} <span className="ml-2 rounded-full bg-amber-50 text-amber-800 px-2.5 py-1 text-xs font-medium">{row.status==="APPROVED"?"Approved application":"Pending application"}</span></p><p className="text-sm text-slate-600">Applying for {row.applyingForGrade.name} · Date of birth: {row.dateOfBirth||"Not recorded"}{row.guardianName?` · Guardian: ${row.guardianName}`:""}</p></div><button disabled={busy} className="btn-outline" onClick={()=>onApplication(row.id,row.status)}>View application</button></div>)}</div>}
        {!hasMatches&&<p className="font-medium text-slate-700">No matching student or open application found.</p>}
        {matches.hasMore?<p className="mt-3 text-sm text-amber-700">More matches exist. Refine the full name before creating an application.</p>:<div className="mt-4 pt-3 border-t border-slate-100 flex flex-wrap justify-between items-center gap-3">{hasMatches&&<span className="text-sm text-slate-600">Different student with the same name?</span>}<button disabled={busy||!activeYear} className={hasMatches?"btn-outline":"btn-primary"} onClick={()=>onNew(query)}><UserPlus size={16}/> New application</button></div>}
      </>}
    </section>}
  </div>;
}
