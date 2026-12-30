"use client";
import { useState, useEffect, useRef } from "react";
import useSWR from "swr";
import { getTodayBS, formatBSDateLong } from "@/lib/bsDate";
import Link from "next/link";
import SchoolSetupChecklist from "./SchoolSetupChecklist";
import { useSchoolSubscription } from "@/hooks/useSchoolSubscription";
import { canRead } from "@/features/subscriptions/subscriptionTypes";
import { CollapsibleList } from "./DashboardWidgets";
import {
  Users, TrendingUp,
  Award, CalendarCheck,
  UserCheck, X, ChevronRight,
  ClipboardList, FileText, UserPlus,
  LayoutGrid, CalendarDays, GraduationCap, UserRoundCheck, ArrowRight, AlertCircle, Plus, Receipt,
} from "lucide-react";

interface Analytics {
  summary: {
    totalStudents: number;
    totalTeachers: number;
    todayPresent: number;
    todayAbsent: number;
    pendingSections: { sectionId: string; sectionName: string; gradeName: string; studentCount: number; marked: number }[];
    pendingAdmissions: number;
    // Is today a weekly day off / holiday? (null if the server couldn't tell)
    todayStatus?: { closed: boolean; reasons: { kind: string; title: string }[] } | null;
    overallAttendanceRate: number;
  };
  classAverages: { gradeName: string; avgGpa: number; avgPct: number; studentCount: number; resultCount?: number }[];
  attendanceOverview: { overallRate: number; gradeWise: { gradeName: string; rate: number }[] };
  termComparison: { examName: string; avgPercentage: number; studentCount: number }[];
}

interface UpcomingEvent {
  id: string;
  title: string;
  date: string;
  endDate?: string | null; // last day of a multi-day entry (a vacation)
  type: string;
  isMaster: boolean;
}

const eventTypeDot: Record<string, string> = {
  EVENT: "bg-emerald-500",
  HOLIDAY: "bg-amber-500",
  MEETING: "bg-blue-500",
  EXAM: "bg-purple-500",
  OTHER: "bg-gray-400",
};

interface AbsentGroup {
  gradeId: string;
  gradeName: string;
  sections: {
    sectionId: string;
    sectionName: string;
    students: { id: string; name: string; rollNo: number | null }[];
  }[];
}

export default function AdminDashboard() {
  const todayBS = getTodayBS();
  const { data: subscription } = useSchoolSubscription();
  const showAnalytics = canRead(subscription, "ANALYTICS");
  const { data: school } = useSWR<{ name: string; nameNp?: string }>("/school");
  const { data: analytics, isLoading, error, mutate: reload } = useSWR<Analytics | null>(
    `/analytics/dashboard?todayBS=${encodeURIComponent(todayBS)}`,
    { revalidateOnFocus: true },
  );
  const { data: upcomingEvents = [], error: eventsError } = useSWR<UpcomingEvent[]>(
    `/calendar-events?from=${encodeURIComponent(todayBS)}&limit=5`,
  );
  const [panelOpen, setPanelOpen] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);
  const { data: absentGroups = [], isLoading: absentLoading, error: absentError, mutate: reloadAbsences } = useSWR<AbsentGroup[]>(
    panelOpen ? `/analytics/absent-students?date=${encodeURIComponent(todayBS)}` : null,
  );

  useEffect(() => {
    if (!panelOpen) return;
    const handler = (e: MouseEvent) => {
      if (panelRef.current && !panelRef.current.contains(e.target as Node)) setPanelOpen(false);
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [panelOpen]);

  useEffect(() => {
    document.body.style.overflow = panelOpen ? "hidden" : "";
    return () => { document.body.style.overflow = ""; };
  }, [panelOpen]);

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-20">
        <div className="animate-pulse text-primary font-display text-xl">Loading dashboard...</div>
      </div>
    );
  }

  if (error && !analytics) {
    return <p role="alert" className="card p-5 text-[15px] text-red-700">
      Could not load the dashboard. <button type="button" className="underline" onClick={() => void reload()}>Retry</button>
    </p>;
  }

  if (!analytics) {
    return (
      <div>
        <h1 className="text-2xl font-display font-bold text-primary mb-4">{school?.name || "Dashboard"}</h1>
        <SchoolSetupChecklist />
      </div>
    );
  }

  const s = analytics.summary;
  const totalToday = s.todayPresent + s.todayAbsent;
  const closedToday = !!s.todayStatus?.closed;
  const pendingSections = s.pendingSections ?? [];
  const notMarked = Math.max(0, s.totalStudents - totalToday);
  const completion = s.totalStudents ? Math.min(100, 100 * totalToday / s.totalStudents) : 0;
  const presentShare = s.totalStudents ? Math.min(100, 100 * s.todayPresent / s.totalStudents) : 0;
  const attentionCount = (pendingSections.length > 0 ? 1 : 0) + (s.pendingAdmissions > 0 ? 1 : 0);
  const closedWhy = (s.todayStatus?.reasons ?? []).map((r) => r.title).join(", ");

  const activeClassAverages = (analytics.classAverages ?? []).filter((c) => c.studentCount > 0);
  const activeGradeAttendance = (analytics.attendanceOverview?.gradeWise ?? []).filter((g) => g.rate > 0);

  const totalAbsentCount = absentGroups.reduce(
    (sum, g) => sum + g.sections.reduce((s2, sec) => s2 + sec.students.length, 0), 0
  );

  return (
    <div className="font-sans">
      {/* ── Overlay ── */}
      {panelOpen && <div className="fixed inset-0 bg-black/30 z-40 transition-opacity" />}

      {/* ── Absent Students Slide Panel ── */}
      <div
        ref={panelRef}
        inert={!panelOpen}
        aria-hidden={!panelOpen}
        className={`fixed top-0 right-0 h-full w-full sm:w-96 bg-white shadow-2xl z-50 flex flex-col transition-transform duration-300 ease-in-out ${panelOpen ? "translate-x-0" : "translate-x-full"}`}
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-gray-100 shrink-0">
          <div>
            <h2 className="font-sans font-semibold text-slate-900 text-base">Absent Today</h2>
            <p className="text-sm text-slate-600 mt-0.5">{formatBSDateLong(todayBS)}</p>
          </div>
          <button type="button" aria-label="Close absent students" onClick={() => setPanelOpen(false)} className="w-8 h-8 flex items-center justify-center rounded-full hover:bg-gray-100 text-slate-600 hover:text-gray-700 transition-colors">
            <X size={16} />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto px-5 py-4">
          {absentLoading ? (
            <div className="flex items-center justify-center py-16">
              <div className="animate-pulse text-[15px] text-slate-600">Loading...</div>
            </div>
          ) : absentError && absentGroups.length === 0 ? (
            <p role="alert" className="text-[15px] text-red-700">
              Could not load absences. <button type="button" onClick={() => void reloadAbsences()} className="underline">Retry</button>
            </p>
          ) : absentGroups.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-16 text-center">
              <div className="w-14 h-14 rounded-full bg-emerald-50 flex items-center justify-center mb-3">
                <UserCheck size={24} className="text-emerald-500" />
              </div>
              <p className="text-[15px] font-medium text-gray-700">No absences today</p>
              {pendingSections.length > 0 && <p className="text-sm text-slate-600 mt-1">Some sections still have attendance to record.</p>}
            </div>
          ) : (
            <div className="space-y-5">
              {absentGroups.map((group) => (
                <div key={group.gradeId}>
                  <div className="flex items-center gap-2 mb-2">
                    <span className="text-sm font-bold text-primary uppercase tracking-wider">Grade {group.gradeName}</span>
                    <div className="flex-1 h-px bg-gray-100" />
                    <span className="text-sm text-slate-600">{group.sections.reduce((s, sec) => s + sec.students.length, 0)} absent</span>
                  </div>
                  {group.sections.map((section) => (
                    <div key={section.sectionId} className="mb-3">
                      {group.sections.length > 1 && (
                        <p className="text-xs text-slate-600 font-medium mb-1 ml-1">Section {section.sectionName}</p>
                      )}
                      <div className="space-y-1">
                        {section.students.map((student) => (
                          <div key={student.id} className="flex items-center gap-3 px-3 py-2 rounded-lg bg-red-50 border border-red-100">
                            <div className="w-6 h-6 rounded-full bg-red-100 flex items-center justify-center shrink-0">
                              <span className="text-[10px] font-bold text-red-500">{student.rollNo ?? "—"}</span>
                            </div>
                            <span className="text-[15px] text-gray-700 font-medium">{student.name}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              ))}
            </div>
          )}
        </div>
        {!absentLoading && absentGroups.length > 0 && (
          <div className="px-5 py-3 border-t border-gray-100 shrink-0">
            <p className="text-sm text-slate-600 text-center">
              {totalAbsentCount} student{totalAbsentCount !== 1 ? "s" : ""} absent across {absentGroups.length} grade{absentGroups.length !== 1 ? "s" : ""}
            </p>
          </div>
        )}
      </div>

      <header className="mb-5 flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-sm font-medium text-slate-700">{school?.name ? "School overview" : "School administration"}</p>
          <h1 className="mt-1 font-sans text-[32px] sm:text-[34px] font-bold tracking-tight text-slate-900 break-words">{school?.name || "School overview"}</h1>
          {school?.nameNp && school.nameNp !== school.name && <p className="mt-1 text-[15px] text-slate-600">{school.nameNp}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-600"><CalendarDays size={15}/>{formatBSDateLong(todayBS)} B.S.</div>
          <Link href="/admin/admissions" className="inline-flex items-center gap-2 rounded-lg bg-teal-700 px-4 py-2.5 text-[15px] font-semibold text-white hover:bg-teal-800"><Plus size={16}/> Manage admissions</Link>
        </div>
      </header>
      <SchoolSetupChecklist />
      {closedToday && <div role="status" className="mb-4 flex items-center gap-2 rounded-lg border border-slate-200 bg-white p-3 text-[15px] text-slate-700"><CalendarDays size={16}/>School closed today{closedWhy && ` · ${closedWhy}`}</div>}
      <div className="mb-5 grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)]">
        <div className="min-w-0 space-y-4">
          <section aria-label="School overview metrics" className="grid grid-cols-2 gap-3">
            {[
              {label:"Total students",value:s.totalStudents,icon:GraduationCap,tone:"bg-blue-50 text-blue-700",detail:"View student roster",href:"/admin/students"},
              {label:"Teachers",value:s.totalTeachers,icon:Users,tone:"bg-indigo-50 text-indigo-700",detail:"View staff accounts",href:"/admin/staff"},
              {label:"Present today",value:totalToday>0?s.todayPresent:null,icon:UserRoundCheck,tone:"bg-emerald-50 text-emerald-700",detail:totalToday>0?`${presentShare.toFixed(1)}% of enrolled`:"Attendance not yet marked",href:null},
              {label:"Absent today",value:totalToday>0?s.todayAbsent:null,icon:UserCheck,tone:"bg-rose-50 text-rose-700",detail:closedToday?"School closed":`${notMarked} not marked separately`,href:null},
            ].map(m=>{
              const contents=<><div className="flex min-w-0 items-center gap-2"><span className={`shrink-0 rounded-lg p-2 ${m.tone}`}><m.icon size={16}/></span><span className="text-sm font-semibold leading-snug text-slate-600">{m.label}</span></div><p className="mt-2 text-[34px] font-bold tabular-nums text-slate-900">{m.value===null?"—":m.value.toLocaleString()}</p><p className="mt-1 text-sm leading-relaxed text-slate-600">{m.detail}</p></>
              const cls="min-w-0 rounded-xl border border-slate-200 bg-white p-3 sm:p-4 text-left";
              return m.href ? <Link key={m.label} href={m.href} className={cls+" hover:border-teal-300 transition-colors"}>{contents}</Link> : m.label==="Absent today"&&s.todayAbsent>0 ? <button key={m.label} type="button" aria-label={`View ${s.todayAbsent} absent students`} onClick={()=>setPanelOpen(true)} className={cls+" hover:border-rose-200 transition-colors"}>{contents}</button> : <div key={m.label} className={cls}>{contents}</div>;
            })}
          </section>
          <section className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5" aria-labelledby="attendance-title">
            <div className="mb-3 flex items-start justify-between gap-2">
              <div><h2 id="attendance-title" className="font-sans text-lg font-semibold text-slate-900">Attendance today</h2><p className="mt-1 text-sm text-slate-600">{formatBSDateLong(todayBS)} B.S.</p></div>
              <span className="shrink-0 rounded-full bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-600">Daily view</span>
            </div>
            <div className="flex flex-col items-center gap-4 min-[400px]:flex-row sm:gap-6">
              <div role="img" aria-label={closedToday?"School closed":`${Math.round(completion)}% attendance marked`} className="grid h-32 w-32 shrink-0 place-items-center rounded-full" style={{background:closedToday?"#e2e8f0":`conic-gradient(#0f766e 0% ${presentShare}%, #df7c7c ${presentShare}% ${completion}%, #e2e8f0 ${completion}% 100%)`}}>
                <div className="flex h-[104px] w-[104px] flex-col items-center justify-center rounded-full bg-white text-center"><span className="text-[34px] font-bold tabular-nums text-slate-900">{closedToday||!s.totalStudents?"—":`${Math.round(completion)}%`}</span><span className="text-sm text-slate-600">marked</span></div>
              </div>
              <div className="w-full min-w-0 flex-1 space-y-2.5 text-sm">
                <div className="flex items-center justify-between gap-2"><span className="flex items-center gap-2 text-slate-600"><i className="h-2 w-2 rounded-full bg-teal-700"/>Present</span><b className="tabular-nums text-slate-800">{s.todayPresent}</b></div>
                <div className="flex items-center justify-between gap-2"><span className="flex items-center gap-2 text-slate-600"><i className="h-2 w-2 rounded-full bg-[#df7c7c]"/>Absent</span><b className="tabular-nums text-slate-800">{s.todayAbsent}</b></div>
                <div className="flex items-center justify-between gap-2"><span className="flex items-center gap-2 text-slate-600"><i className="h-2 w-2 rounded-full bg-slate-300"/>Not marked</span><b className="tabular-nums text-slate-800">{closedToday?"—":notMarked}</b></div>
                <div className="flex items-center justify-between border-t border-slate-100 pt-2.5"><span className="text-slate-600">Recorded</span><b className="tabular-nums text-slate-800">{totalToday} / {s.totalStudents}</b></div>
              </div>
            </div>
            <p className="mt-3 text-sm text-slate-600">Unmarked students are not counted as absent.</p>
          </section>
          <section className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5" aria-labelledby="dashboard-quick-access">
            <h2 id="dashboard-quick-access" className="font-sans text-lg font-semibold text-slate-900">Quick access</h2><p className="mb-3 mt-1 text-sm text-slate-600">Frequently used tools</p>
            <div className="grid grid-cols-1 gap-2 min-[400px]:grid-cols-2">
              {[
                { href: "/admin/students", label: "Students", icon: Users },
                { href: "/admin/exam-routine", label: "Exam routine", icon: CalendarDays },
                { href: "/accountant/fees", label: "Fee overview", icon: Receipt },
                { href: "/admin/report-reprint", label: "Report cards", icon: FileText },
              ].map(action=><Link key={action.href} href={action.href} className="flex min-w-0 items-center gap-2 rounded-lg border border-slate-200 px-2.5 py-2.5 text-sm font-medium text-slate-700 hover:bg-[#f5f7fa] hover:border-teal-200"><action.icon size={16} className="shrink-0 text-teal-700"/><span className="min-w-0 flex-1">{action.label}</span><ArrowRight size={14} className="shrink-0 text-slate-400"/></Link>)}
            </div>
          </section>
        </div>
        <div className="min-w-0 space-y-4">
          <section className="rounded-xl border border-slate-200 border-t-[3px] border-t-teal-700 bg-white p-4 sm:p-5" aria-labelledby="attention-title">
            <div className="mb-3 flex items-start justify-between gap-2">
              <div><h2 id="attention-title" className="font-sans text-lg font-semibold text-slate-900">Needs your attention</h2><p className="mt-1 text-sm text-slate-600">Resolve outstanding school tasks.</p></div>
              <span className="shrink-0 rounded-full bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-600">{attentionCount} {attentionCount===1?"action":"actions"}</span>
            </div>
            <div className="divide-y divide-slate-100">
              {!closedToday&&pendingSections.length>0&&<div className="flex items-center gap-2.5 py-3"><span className="shrink-0 rounded-lg bg-amber-50 p-2 text-amber-700"><AlertCircle size={17}/></span><div className="min-w-0 flex-1"><p className="text-[15px] font-semibold text-slate-900">Attendance incomplete</p><p className="mt-1 text-sm text-slate-600">{pendingSections.length} {pendingSections.length===1?"section":"sections"} · {notMarked} unmarked</p></div></div>}
              {s.pendingAdmissions>0&&<div className="flex items-center gap-2.5 py-3"><span className="shrink-0 rounded-lg bg-teal-50 p-2 text-teal-700"><GraduationCap size={17}/></span><div className="min-w-0 flex-1"><p className="text-[15px] font-semibold text-slate-900">{s.pendingAdmissions} admission {s.pendingAdmissions===1?"application":"applications"}</p><p className="mt-1 text-sm text-slate-600">Awaiting school approval</p></div><Link href="/admin/admissions?status=PENDING" className="inline-flex shrink-0 items-center gap-1 text-sm font-semibold text-teal-700 hover:underline">Review <ArrowRight size={13}/></Link></div>}
              {attentionCount===0&&<div className="flex items-center gap-2 py-3 text-[15px] text-teal-700"><CalendarCheck size={18}/> You are all caught up.</div>}
            </div>
          </section>
          <section className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5" aria-labelledby="upcoming-events">
            <div className="mb-3 flex items-start justify-between gap-2"><div><h2 id="upcoming-events" className="font-sans text-lg font-semibold text-slate-900">Upcoming events</h2><p className="mt-1 text-sm text-slate-600">School calendar</p></div><Link href="/admin/calendar" className="inline-flex shrink-0 items-center gap-1 text-sm font-semibold text-teal-700 hover:underline">Calendar <ArrowRight size={13}/></Link></div>
            {eventsError&&upcomingEvents.length===0?<p className="text-[15px] text-slate-600">Calendar events are unavailable.</p>:upcomingEvents.length===0?<p className="text-[15px] text-slate-600">No upcoming events.</p>:<div className="divide-y divide-slate-100">{upcomingEvents.map(ev=><div key={ev.id} className="flex items-center gap-3 py-2.5"><span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg border border-slate-200 text-slate-600"><CalendarDays size={18}/></span><div className="min-w-0 flex-1"><p className="text-[15px] font-semibold text-slate-800">{ev.title}</p><p className="mt-0.5 text-sm leading-relaxed text-slate-600">{formatBSDateLong(ev.date)}{ev.endDate?` → ${formatBSDateLong(ev.endDate)}`:""}</p></div><span className={`h-2 w-2 shrink-0 rounded-full ${eventTypeDot[ev.type]||eventTypeDot.OTHER}`}/></div>)}</div>}
          </section>
        </div>
      </div>
      {showAnalytics && <section className="mb-6" aria-labelledby="academic-performance">
        <div className="mb-3">
          <h2 id="academic-performance" className="font-sans text-xl font-semibold text-slate-900">Academic performance</h2>
          <p className="mt-1 text-sm text-slate-600">Compare class averages and exam-term results for the active academic year.</p>
        </div>
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          <section className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5" aria-labelledby="class-performance-title">
            <div className="mb-5 flex items-start gap-3">
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-teal-50 text-teal-700"><TrendingUp size={20}/></span>
              <div><h3 id="class-performance-title" className="font-sans text-lg font-semibold text-slate-900">Class-wise performance</h3><p className="mt-1 text-sm text-slate-600">Average consolidated percentage by class</p></div>
            </div>
            {activeClassAverages.length === 0 ? <div className="rounded-lg bg-[#f5f7fa] p-5 text-center"><p className="font-medium text-slate-700">No classes with enrolled students yet.</p><p className="mt-1 text-sm text-slate-600">Class performance appears when results become available.</p></div> : (
              <div className="space-y-4">
                <CollapsibleList limit={5}>
                  {activeClassAverages.map(c => {
                    // Older API deployments cannot distinguish a missing consolidated result from an average of zero.
                    const hasResult = c.resultCount !== undefined ? c.resultCount > 0 : c.avgPct !== 0 || c.avgGpa !== 0;
                    return <div key={c.gradeName} className="min-w-0">
                      <div className="mb-1.5 flex items-center justify-between gap-3">
                        <div className="min-w-0"><p className="text-[15px] font-semibold text-slate-800">{c.gradeName.startsWith("Grade") ? c.gradeName : `Grade ${c.gradeName}`}</p><p className="text-xs text-slate-600">{c.studentCount} enrolled</p></div>
                        <span className={hasResult ? "shrink-0 text-lg font-semibold tabular-nums text-slate-900" : "shrink-0 rounded-full bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-600"}>{hasResult ? `${c.avgPct.toFixed(1)}%` : "No average yet"}</span>
                      </div>
                      <div className="h-2.5 overflow-hidden rounded-full bg-slate-100" aria-hidden="true"><div className="h-full rounded-full bg-teal-700" style={{width:hasResult?`${Math.max(0,Math.min(100,c.avgPct))}%`:"0%"}} /></div>
                    </div>;
                  })}
                </CollapsibleList>
                <p className="border-t border-slate-100 pt-3 text-xs leading-relaxed text-slate-600">Average percentage is based on available consolidated results. Enrollment is shown separately.</p>
              </div>
            )}
          </section>
          <section className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5" aria-labelledby="term-performance-title">
            <div className="mb-5 flex items-start gap-3">
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-teal-50 text-teal-700"><CalendarCheck size={20}/></span>
              <div><h3 id="term-performance-title" className="font-sans text-lg font-semibold text-slate-900">Term comparison</h3><p className="mt-1 text-sm text-slate-600">Average percentage across recorded exam marks</p></div>
            </div>
            {analytics.termComparison.length === 0 || !analytics.termComparison.some(t=>t.studentCount>0) ? (
              <div className="flex min-h-44 flex-col items-center justify-center gap-2 rounded-lg bg-[#f5f7fa] p-5 text-center">
                <CalendarCheck size={28} className="text-slate-400" aria-hidden="true"/>
                <p className="font-semibold text-slate-800">No term results yet</p><p className="max-w-xs text-sm leading-relaxed text-slate-600">Term comparisons will appear automatically once exam marks are recorded.</p>
              </div>
            ) : (
              <>
                <div className="flex items-stretch gap-2">
                  <div aria-hidden="true" className="flex h-40 shrink-0 flex-col justify-between pb-0.5 text-xs tabular-nums text-slate-600"><span>100%</span><span>50%</span><span>0%</span></div>
                  <div className="min-w-0 flex-1 overflow-x-auto">
                    <div style={{gridTemplateColumns:`repeat(${analytics.termComparison.length}, minmax(74px,1fr))`}} className="grid gap-2 sm:gap-4">
                      {analytics.termComparison.map(t => (
                        <div key={t.examName} className="min-w-0 text-center">
                          <div className="relative h-40 border-b border-slate-200">
                            <div className="absolute inset-x-0 top-0 border-t border-dashed border-slate-200" aria-hidden="true"/>
                            <div className="absolute inset-x-0 top-1/2 border-t border-dashed border-slate-200" aria-hidden="true"/>
                            <div className="absolute inset-x-0 bottom-0 flex justify-center">
                              {t.studentCount>0?<div className="w-11 rounded-t-md bg-teal-700 sm:w-14" style={{height:`${Math.max(0,Math.min(100,t.avgPercentage))*1.6}px`}} aria-hidden="true"/>:<span className="mb-2 text-xs font-medium text-slate-500">—</span>}
                            </div>
                          </div>
                          <p className="mt-2 text-[15px] font-semibold tabular-nums text-slate-900">{t.studentCount>0?`${t.avgPercentage.toFixed(1)}%`:"—"}</p>
                          <p className="mt-0.5 text-sm font-medium leading-snug text-slate-700">{t.examName}</p>
                          <p className="mt-1 text-xs text-slate-600">{t.studentCount>0?`${t.studentCount} students`:"Not recorded"}</p>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
                <p className="mt-4 border-t border-slate-100 pt-3 text-xs leading-relaxed text-slate-600">Counts reflect students with recorded marks. Terms may cover different groups of students.</p>
              </>
            )}
          </section>
        </div>
      </section>}
      {showAnalytics && activeGradeAttendance.length > 0 && <section className="mb-6 rounded-xl border border-slate-200 bg-white p-4 sm:p-5" aria-labelledby="grade-attendance-title">
        <h2 id="grade-attendance-title" className="font-sans text-lg font-semibold text-slate-900">Attendance by class</h2><p className="mb-4 mt-1 text-sm text-slate-600">Recorded attendance for the active academic year, not just today.</p>
        <div className="grid gap-3 sm:grid-cols-2">
          {activeGradeAttendance.map(g=><div key={g.gradeName} className="rounded-lg border border-slate-100 p-3"><div className="mb-2 flex justify-between text-sm font-medium text-slate-700"><span>{g.gradeName}</span><span className="font-semibold tabular-nums">{g.rate}%</span></div><div className="h-2 rounded-full bg-slate-100 overflow-hidden"><div className="h-full rounded-full bg-teal-700" style={{width:`${Math.max(0,Math.min(100,g.rate))}%`}}/></div></div>)}
        </div>
      </section>}
    </div>
  );
}
