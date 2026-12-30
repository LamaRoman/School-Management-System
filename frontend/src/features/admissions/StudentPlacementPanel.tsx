"use client";
import { useState } from "react";
import useSWR, { useSWRConfig } from "swr";
import toast from "react-hot-toast";
import { Search, UserRoundCheck, ArrowLeftRight } from "lucide-react";
import { api, getErrorMessage } from "@/lib/api";
import { BS_MONTH_NAMES, getCurrentBSMonthName } from "@/lib/bsDate";
import type { AcademicYear, Grade } from "@/hooks/useReferenceData";
import DataState from "@/components/ui/DataState";

type Year = { id: string; yearBS: string };
export type PlacementStudent = { id: string; name: string; rollNo: number | null; sectionId: string;
  section: { name: string; grade: { id: string; name: string; academicYear: Year } };
  nextGrade?: { id: string; name: string } | null; sameGrade?: { id: string; name: string } | null;
};
type Student = PlacementStudent;
type RollOptions = { currentRoll: number | null; currentRollAvailable: boolean; availableRolls: number[] };

export default function StudentPlacementPanel({mode, grades, activeYear, initialStudent, onClose, onFinished}: {mode: "returning" | "transfer"; grades: Grade[]; activeYear: AcademicYear | null; initialStudent?: PlacementStudent; onClose?: () => void; onFinished?: () => void | Promise<void>}) {
  const returning = mode === "returning";
  const { mutate } = useSWRConfig();
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [student, setStudent] = useState<Student | null>(initialStudent ?? null);
  const [selectedGradeId, setSelectedGradeId] = useState(initialStudent?.nextGrade?.id ?? initialStudent?.sameGrade?.id ?? "");
  const [section, setSection] = useState("");
  const [roll, setRoll] = useState("");
  const [feeStartMonth, setMonth] = useState(() => returning ? BS_MONTH_NAMES[0] : getCurrentBSMonthName());
  const [saving, setSaving] = useState(false);
  const listKey = activeYear && !initialStudent ? `/admissions/placements?${new URLSearchParams({mode, search: query})}` : null;
  const list = useSWR<Student[]>(listKey);
  const rollList = useSWR<RollOptions>(student && section ? `/admissions/placements/rolls?${new URLSearchParams({mode, studentId: student.id, newSectionId: section})}` : null);
  const gradeId = returning ? selectedGradeId : student?.section.grade.id;
  const destination = grades.find(g => g.id === gradeId);
  const sections = destination?.sections.filter(s => returning || s.id !== student?.sectionId) ?? [];
  const validRoll = !!roll && rollList.data?.availableRolls.includes(Number(roll));
  function select(row: Student) { setStudent(row); setSelectedGradeId(row.nextGrade?.id ?? row.sameGrade?.id ?? ""); setSection(""); setRoll(""); setMonth(returning ? BS_MONTH_NAMES[0] : getCurrentBSMonthName()); }
  async function save() {
    if (!student || !section || !validRoll || saving || rollList.error) return;
    setSaving(true);
    try {
      const result = await api.post<{message:string}>(`/admissions/placements/${mode}`, {studentId: student.id, newSectionId: section, rollNo: Number(roll), ...(returning ? {feeStartMonth} : {})});
      toast.success(result.message); setStudent(null); setSection(""); setRoll("");
      if (listKey) await list.mutate();
      if (onFinished) await onFinished();
      void mutate(key => typeof key === "string" && (key.startsWith("/students?") || key.startsWith("/grades?")));
    } catch (err) { toast.error(getErrorMessage(err)); void rollList.mutate(); }
    finally { setSaving(false); }
  }
  return <section className="space-y-4">
    {!initialStudent && <div className="card p-5">
      <h2 className="text-lg font-semibold text-primary">{returning ? "Find a returning student" : "Find a student to transfer"}</h2>
      <p className="mt-1 text-sm text-slate-600">{returning ? "Search for an existing student. The next grade is suggested automatically; choose the same grade if they are repeating. No new student record is created." : "Move an enrolled student to another section of the same grade. Their records stay intact."}</p>
      <form className="mt-4 flex gap-2 flex-wrap" onSubmit={e => {e.preventDefault(); setStudent(null); setSection(""); setRoll(""); setQuery(search.trim());}}>
        <input className="input flex-1 min-w-[180px]" aria-label="Student name" placeholder="Search student name" value={search} disabled={saving} maxLength={200} onChange={e => setSearch(e.target.value)}/>
        <button className="btn-primary" disabled={saving || !activeYear}><Search size={16}/> Search</button>
      </form>
      {activeYear && <p className="mt-3 text-xs text-slate-500">Academic year {activeYear.yearBS} B.S.{list.data?.length === 50 ? " · Refine your search for more results" : ""}</p>}
    </div>}
    {student && <div className="card p-5 border border-teal-200">
      <div className="flex justify-between gap-2"><h3 className="font-semibold text-primary">{returning ? "Re-enroll" : "Transfer"} {student.name}</h3><button disabled={saving} className="btn-ghost" onClick={() => {setStudent(null);onClose?.();}}>Cancel</button></div>
      <p className="text-sm text-slate-600 mt-1">{student.section.grade.academicYear.yearBS} B.S. · {student.section.grade.name} {student.section.name} · Roll {student.rollNo ?? "—"}</p>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 mt-4">
        {returning ? <label className="label">Grade<select className="input mt-1" aria-label="Grade" value={selectedGradeId} disabled={saving} onChange={e => {setSelectedGradeId(e.target.value);setSection("");setRoll("");}}><option value="">Select grade</option>{student.nextGrade && <option value={student.nextGrade.id}>{student.nextGrade.name} (Promote)</option>}{student.sameGrade && <option value={student.sameGrade.id}>{student.sameGrade.name} (Repeat)</option>}</select></label> : <label className="label">Grade<input className="input mt-1" value={destination?.name ?? "Unavailable"} readOnly/></label>}
        <label className="label">Section<select className="input mt-1" aria-label="Section" disabled={saving} value={section} onChange={e => {setSection(e.target.value);setRoll("");}}><option value="">Select section</option>{sections.map(s => <option key={s.id} value={s.id}>Section {s.name}</option>)}</select></label>
        <label className="label">Roll number<select className="input mt-1" aria-label="Roll number" value={validRoll ? roll : ""} disabled={!rollList.data || saving || !!rollList.error} onChange={e => setRoll(e.target.value)}><option value="">Select available roll</option>{rollList.data?.availableRolls.map(n => <option key={n} value={n}>{n}</option>)}</select></label>
        {returning && <label className="label">Fee start month<select className="input mt-1" aria-label="Fee start month" disabled={saving} value={feeStartMonth} onChange={e => setMonth(e.target.value)}>{BS_MONTH_NAMES.map(m => <option key={m}>{m}</option>)}</select></label>}
      </div>
      {rollList.error && <p className="text-red-700 text-sm mt-2">Could not load available rolls. <button className="underline" onClick={() => void rollList.mutate()}>Retry</button></p>}
      {sections.length === 0 && <p className="mt-2 text-sm text-amber-700">No destination section is configured for this grade.</p>}
      <div className="mt-5 flex justify-end"><button className="btn-primary" disabled={!validRoll || !section || saving || !!rollList.error} onClick={save}>{returning ? <UserRoundCheck size={16}/> : <ArrowLeftRight size={16}/>} {saving ? "Saving…" : returning ? "Re-enroll student" : "Transfer section"}</button></div>
    </div>}
    {!student && !initialStudent && <div className="card p-5">
      {!activeYear ? <DataState kind="empty" title="No active academic year"/> : list.error ? <DataState kind="error" title="Could not load students" retry={() => void list.mutate()}/> : list.isLoading ? <DataState kind="loading" title="Loading students…"/> : !list.data?.length ? <DataState kind="empty" title={returning ? "No returning students found" : "No students found"} detail={returning ? "Students from earlier academic years appear here when the new academic year is active." : "Try another name."}/> : <div className="divide-y divide-slate-100">{list.data.map(row => <div key={row.id} className="py-3 flex flex-wrap items-center justify-between gap-3"><div><p className="font-semibold text-slate-800">{row.name}</p><p className="text-sm text-slate-600">{row.section.grade.academicYear.yearBS} B.S. · {row.section.grade.name} {row.section.name} · Roll {row.rollNo ?? "—"}</p>{returning && <p className="mt-1 text-sm font-medium text-teal-700">{row.nextGrade ? `Suggested: ${row.nextGrade.name}` : row.sameGrade ? "No higher grade configured · Repeat only" : "Set up the destination grade first"} · {activeYear.yearBS} B.S.</p>}</div><button disabled={saving || (returning && !row.nextGrade && !row.sameGrade)} className="btn-outline" onClick={() => select(row)}>{returning ? "Re-enroll" : "Transfer"}</button></div>)}</div>}
    </div>}
  </section>;
}
