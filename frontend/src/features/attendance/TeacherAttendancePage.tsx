"use client";
import { useState } from "react";
import useSWR from "swr";
import { api, getErrorMessage } from "@/lib/api";
import BSDatePicker from "@/components/ui/BSDatePicker";
import { useMyAssignments, type ClassTeacherSection } from "@/hooks/useReferenceData";
import toast from "react-hot-toast";
import { Save, ChevronLeft, ChevronRight, Check, X, Minus, Users, CalendarDays } from "lucide-react";
import { useSchoolSubscription } from "@/hooks/useSchoolSubscription";
import { canWrite } from "@/features/subscriptions/subscriptionTypes";
import {
  getTodayBS,
  getPreviousDayBS,
  getNextDayBS,
  isFutureBS,
  isTodayBS,
  formatBSDateLong,
  formatGradeSection,
} from "@/lib/bsDate";

interface AttendanceRecord {
  studentId: string;
  studentName: string;
  rollNo: number | null;
  status: "PRESENT" | "ABSENT" | null;
  remarks: string | null;
  isMarked: boolean;
}

interface DayReason { kind: "WEEKLY_OFF" | "SCHOOL_HOLIDAY" | "NATIONAL_HOLIDAY"; title: string }
interface DayStatus { date: string; closed: boolean; reasons: DayReason[] }

function reasonText(r: DayReason): string {
  if (r.kind === "WEEKLY_OFF") return `${r.title} (weekly day off)`;
  if (r.kind === "SCHOOL_HOLIDAY") return `${r.title} (school holiday)`;
  return `${r.title} (public holiday)`;
}

export default function AttendancePage() {
  const { classTeacherSections: mySections, loading } = useMyAssignments();
  const [pickedSection, setPickedSection] = useState<ClassTeacherSection | null>(null);
  const [date, setDate] = useState(getTodayBS());
  const [saving, setSaving] = useState(false);
  // What the server holds is `fetchedRecords`; the teacher's unsaved taps are laid over it in
  // `edits`. What is shown is derived from both plus the kind of day, so nothing has to be
  // re-seeded when the day status arrives, and a background revalidation can never throw
  // away taps that have not been saved yet.
  const [edits, setEdits] = useState<Record<string, "PRESENT" | "ABSENT">>({});
  const {data:subscription}=useSchoolSubscription();
  const canEdit=canWrite(subscription,"CORE");

  const selectedSection = pickedSection ?? mySections[0] ?? null;

  // Weekly day off / school holiday / public holiday? On a closed day the list is shown GREY
  // (nothing recorded, nobody assumed present) and the teacher can press All Present or tap
  // students individually. Informational only: nothing is blocked or confirmed.
  const { data: dayStatus, error: dayError, isLoading: dayLoading } = useSWR<DayStatus>(date ? `/daily-attendance/day?date=${date}` : null);
  const closed = !!dayStatus?.closed;

  // Save posts the roster against the *currently* selected sectionId and date, so what is
  // on screen has to belong to that pair. Keying the fetch on both makes it so by
  // construction — a response for the section or day the teacher just left can only ever
  // populate its own cache entry.
  const attendanceKey =
    selectedSection && date
      ? `/daily-attendance?sectionId=${selectedSection.sectionId}&date=${date}&academicYearId=${selectedSection.academicYearId}`
      : null;
  const {
    data: fetchedRecords,
    error: recordsError,
    isLoading: loadingRecords,
    mutate: reloadAttendance,
  } = useSWR<AttendanceRecord[]>(attendanceKey);

  // Unsaved taps belong to one section + day.
  const [previousAttendanceKey, setPreviousAttendanceKey] = useState(attendanceKey);
  if (attendanceKey !== previousAttendanceKey) {
    setPreviousAttendanceKey(attendanceKey);
    setEdits({});
  }

  const showRecords = (raw: AttendanceRecord[], e: Record<string, "PRESENT" | "ABSENT">): AttendanceRecord[] =>
    raw.map((r) => ({ ...r, status: e[r.studentId] ?? r.status ?? (closed ? null : "PRESENT") }));
  const records = showRecords(fetchedRecords ?? [], edits);
  const baseline = showRecords(fetchedRecords ?? [], {});
  const hasChanges = records.some((r,i)=>r.status!==baseline[i]?.status);
  const unmarkedCount=records.filter(r=>r.status===null).length;

  const toggleStatus = (studentId: string) => {
    if(!canEdit||saving||isFutureBS(date)||loadingRecords||dayLoading||recordsError||dayError)return;
    const current = records.find((r) => r.studentId === studentId)?.status ?? null;
    // First tap on a grey student marks them present; after that a tap flips present/absent.
    setEdits((prev) => ({ ...prev, [studentId]: current === "PRESENT" ? "ABSENT" : "PRESENT" }));
  };

  const markAllPresent = () => {
    if(!canEdit||saving||isFutureBS(date)||loadingRecords||dayLoading||recordsError||dayError)return;
    setEdits(Object.fromEntries((fetchedRecords ?? []).map((r) => [r.studentId, "PRESENT" as const])));
  };

  const handleSave = async () => {
    if (!selectedSection || loadingRecords || !canEdit || saving || !canSave) return;

    // Prevent saving attendance for future dates
    if (isFutureBS(date)) {
      toast.error("Cannot save attendance for future dates");
      return;
    }

    setSaving(true);
    try {
      await api.post("/daily-attendance/bulk", {
        sectionId: selectedSection.sectionId,
        date,
        academicYearId: selectedSection.academicYearId,
        // Only students that have a status are sent: on a closed day, grey students are left out.
        records: records
          .filter((r) => r.status !== null)
          .map((r) => ({ studentId: r.studentId, status: r.status, remarks: r.remarks })),
      });
      // Read it back: report what the server now holds, not what we think we sent.
      const fresh = await reloadAttendance();
      setEdits({});
      const stored = showRecords(fresh ?? [], {});
      const present = stored.filter((r) => r.status === "PRESENT").length;
      const absent = stored.filter((r) => r.status === "ABSENT").length;
      toast.success(`Saved: ${present} present, ${absent} absent`);
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally { setSaving(false); }
  };

  const handlePreviousDay = () => {
    setDate(getPreviousDayBS(date));
  };

  const handleNextDay = () => {
    const nextDay = getNextDayBS(date);
    // Don't allow navigating to future dates
    if (isFutureBS(nextDay)) return;
    setDate(nextDay);
  };

  const isNextDisabled = isTodayBS(date) || isFutureBS(date);

  const presentCount = records.filter((r) => r.status === "PRESENT").length;
  const absentCount = records.filter((r) => r.status === "ABSENT").length;
  // An ordinary day nobody has saved shows every student as present by default. That default
  // is not a record, so say so — and let it be saved without having to tap something first.
  // A closed day never nags: nothing is saved there unless the teacher marks something.
  const unsavedDay = (fetchedRecords ?? []).length > 0 && (fetchedRecords ?? []).some((r) => !r.isMarked);
  const canSave =
    canEdit && !recordsError && !dayError && (fetchedRecords ?? []).length > 0 &&
    (closed ? hasChanges : hasChanges || unsavedDay) &&
    !isFutureBS(date) &&
    !dayLoading;

  if (loading) {
    return (
      <div className="max-w-lg mx-auto p-4">
        <div className="card p-8 text-center text-gray-400">Loading...</div>
      </div>
    );
  }

  if (mySections.length === 0) {
    return (
      <div className="max-w-lg mx-auto p-4">
        <div className="card p-8 text-center text-gray-400">
          You are not assigned as a class teacher.
        </div>
      </div>
    );
  }

  return (
    <main className="mx-auto max-w-6xl space-y-4 px-4 py-5 sm:px-6 xl:px-8">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div><h1 className="font-sans text-3xl font-bold tracking-tight text-slate-900">Attendance</h1><p className="mt-1 text-sm text-slate-600">{selectedSection?formatGradeSection(selectedSection.gradeName,selectedSection.sectionName):""} · Daily class attendance</p></div>
        {mySections.length>1&&<label className="w-full sm:w-auto"><span className="sr-only">Class and section</span><select aria-label="Class and section" className="input" value={selectedSection?.assignmentId||""} disabled={saving} onChange={event=>{const sec=mySections.find(s=>s.assignmentId===event.target.value);if(sec)setPickedSection(sec);}}>{mySections.map(s=><option key={s.assignmentId} value={s.assignmentId}>{formatGradeSection(s.gradeName,s.sectionName)}</option>)}</select></label>}
      </header>
      <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-3 sm:px-4">
        <div className="flex min-w-0 items-center gap-2"><button type="button" aria-label="Previous day" onClick={handlePreviousDay} disabled={saving} className="grid size-10 shrink-0 place-items-center rounded-lg border border-slate-200 text-slate-600 hover:bg-[#e4f2ee] disabled:opacity-40"><ChevronLeft size={19}/></button><div className="min-w-0 px-1"><p className="flex flex-wrap items-center gap-x-2 gap-y-1 font-bold text-slate-900"><CalendarDays size={16} className="hidden shrink-0 text-teal-700 sm:block"/>{formatBSDateLong(date)}{isTodayBS(date)&&<span className="rounded-md bg-teal-50 px-2 py-1 text-xs font-medium text-teal-800">Today</span>}</p></div><button type="button" aria-label="Next day" onClick={handleNextDay} disabled={isNextDisabled||saving} className="grid size-10 shrink-0 place-items-center rounded-lg border border-slate-200 text-slate-600 hover:bg-[#e4f2ee] disabled:opacity-40"><ChevronRight size={19}/></button></div>
        <BSDatePicker className="w-full max-w-[15rem] sm:w-48" value={date} onChange={setDate} disabled={saving} disableFuture label="Jump to date (BS)"/>
      </section>
      {isFutureBS(date)&&<p role="status" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">Cannot mark attendance for future dates.</p>}
      {closed&&!isFutureBS(date)&&!dayLoading&&<div className="rounded-lg border border-slate-200 bg-white p-3"><p className="font-semibold text-slate-700">Closed: {(dayStatus?.reasons??[]).map(reasonText).join(", ")}</p><p className="mt-1 text-sm text-slate-600">Attendance isn't normally taken on this day. Press All Present or choose individual statuses only if school was held.</p></div>}
      {(recordsError||dayError)&&<div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">Attendance could not be loaded for this date. Choose another date or reload before editing.</div>}
      {!dayLoading&&<>
        {!closed&&unsavedDay&&!isFutureBS(date)&&!loadingRecords&&!recordsError&&!dayError&&<p role="status" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">Not saved yet. {fetchedRecords?.filter(r=>!r.isMarked).length??0} records are unmarked on the server. Ordinary days show present by default; set absences, then save.</p>}
        {!canEdit&&<p role="status" className="rounded-lg border border-slate-200 bg-white p-3 text-sm text-slate-700">Attendance is read-only. Contact your school administrator.</p>}
        <section className="grid grid-cols-2 gap-2 sm:grid-cols-4 sm:gap-3" aria-label="Attendance summary">
          {[["Present",presentCount,"text-teal-800","bg-teal-50",Check],["Absent",absentCount,"text-rose-700","bg-rose-50",X],["Unmarked",unmarkedCount,"text-slate-700","bg-slate-100",Minus],["Total",records.length,"text-slate-900","bg-slate-100",Users]].map(([label,n,tone,bg,Icon])=>{const MetricIcon=Icon as typeof Check;return <div key={String(label)} className="flex min-w-0 items-center gap-2 rounded-lg border border-slate-200 bg-white p-3 sm:gap-3 sm:p-4"><span className={`grid size-9 shrink-0 place-items-center rounded-lg ${bg} ${tone}`}><MetricIcon size={18}/></span><div className="min-w-0"><p className="text-xs font-semibold leading-tight text-slate-600">{String(label)}{unsavedDay&&!closed&&label==="Present"?" (draft)":""}</p><p className={`mt-1 text-xl font-bold tabular-nums ${tone}`}>{n as number}</p></div></div>;})}
        </section>
        <section className="overflow-hidden rounded-xl border border-slate-200 bg-white">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-4 py-3"><div><h2 className="font-sans text-lg font-bold text-slate-900">Class roster</h2><p className="mt-1 text-sm text-slate-600">{hasChanges?"Unsaved changes":unsavedDay?"Review and save attendance":"Attendance recorded"}</p></div><div className="flex flex-wrap items-center gap-2"><button type="button" onClick={markAllPresent} disabled={!canEdit||isFutureBS(date)||loadingRecords||saving||!!recordsError||!!dayError||!records.length} className="btn-outline"><Check size={16}/> All Present</button><button type="button" onClick={handleSave} disabled={saving||!canSave||loadingRecords} className="btn-primary"><Save size={16}/> {saving?"Saving…":"Save Attendance"}</button></div></div>
          {loadingRecords?<p role="status" className="p-8 text-center text-sm text-slate-600">Loading attendance…</p>:records.length===0?<p className="p-8 text-center text-sm text-slate-600">{recordsError?"Unable to load students.":"No students found"}</p>:<table className="w-full table-fixed text-left text-sm"><thead className="border-b border-slate-200 bg-[#f5f7fa] text-xs font-semibold text-slate-600"><tr><th scope="col" className="w-14 px-3 py-2.5 text-center sm:w-20">Roll</th><th scope="col" className="px-2 py-2.5 sm:px-3">Student name</th><th scope="col" className="w-28 px-2 py-2.5 text-center sm:w-40 sm:px-3">Status</th></tr></thead><tbody className="divide-y divide-slate-100">{records.map(r=><tr key={r.studentId} className="hover:bg-[#edf6f3]"><td className="px-2 py-2.5 text-center tabular-nums text-slate-600">{r.rollNo||"—"}</td><td className="break-words px-2 py-2.5 font-medium text-slate-800 sm:px-3">{r.studentName}</td><td className="px-2 py-1.5 text-center sm:px-3"><button type="button" aria-label={`Toggle attendance for ${r.studentName}, ${r.status??"unmarked"}`} onClick={()=>toggleStatus(r.studentId)} disabled={!canEdit||saving||isFutureBS(date)||!!recordsError||!!dayError} className={`inline-flex min-h-10 w-full max-w-32 items-center justify-center gap-1.5 rounded-md border px-1.5 py-1.5 text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-60 sm:text-sm ${r.status==="PRESENT"?"border-teal-100 bg-teal-50 text-teal-800 hover:bg-[#d7eee7]":r.status==="ABSENT"?"border-rose-100 bg-rose-50 text-rose-700 hover:bg-rose-100":"border-slate-200 bg-slate-100 text-slate-600 hover:bg-slate-200"}`}>{r.status==="PRESENT"?<Check size={15}/>:r.status==="ABSENT"?<X size={15}/>:<Minus size={15}/>} {r.status==="PRESENT"?"Present":r.status==="ABSENT"?"Absent":"Unmarked"}</button></td></tr>)}</tbody></table>}
        </section>
      </>}
      {canSave&&<div className="fixed inset-x-0 bottom-0 z-20 border-t border-slate-200 bg-white p-3 shadow-lg sm:hidden"><button type="button" onClick={handleSave} disabled={saving} className="btn-primary w-full"><Save size={16}/>{saving?"Saving…":`Save Attendance (${presentCount}P / ${absentCount}A)`}</button></div>}
      {canSave&&<div className="h-16 sm:hidden"/>}
    </main>
  );
}
