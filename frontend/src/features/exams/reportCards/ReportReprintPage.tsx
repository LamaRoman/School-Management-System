"use client";

import { useState } from "react";
import useSWR from "swr";
import toast from "react-hot-toast";
import { Printer } from "lucide-react";
import { getErrorMessage } from "@/lib/api";
import type { AcademicYear, ExamType, Grade } from "@/hooks/useReferenceData";
import { useReportPrinting } from "./useReportPrinting";
import ReportCardPreview from "./ReportCardPreview";
import DataState from "@/components/ui/DataState";

interface Student { id: string; name: string; rollNo: number | null }

const unknownSection = "unknown";
const annualReport = "annual";

export default function ReportReprintPage() {
  const [yearChoice, setYearChoice] = useState("");
  const [gradeId, setGradeId] = useState("");
  const [sectionId, setSectionId] = useState("");
  const [studentId, setStudentId] = useState("");
  const [examId, setExamId] = useState("");
  const [printing, setPrinting] = useState(false);
  const [mode, setMode] = useState<"color" | "bw">("color");
  const [search, setSearch] = useState("");
  const { printReport, printOptions } = useReportPrinting();

  const { data: years = [], error: yearsError, isLoading: yearsLoading, mutate: reloadYears } = useSWR<AcademicYear[]>("/academic-years");
  const yearId = yearChoice || years.find(year => year.isActive)?.id || "";
  const { data: grades = [], error: gradesError, isLoading: gradesLoading, mutate: reloadGrades } = useSWR<Grade[]>(
    yearId ? `/grades?academicYearId=${yearId}` : null,
  );
  const { data: exams = [], error: examsError, isLoading: examsLoading, mutate: reloadExams } = useSWR<ExamType[]>(
    yearId ? `/exam-types?academicYearId=${yearId}` : null,
  );
  const rosterQuery = new URLSearchParams({ gradeId });
  if (sectionId && sectionId !== unknownSection) rosterQuery.set("sectionId", sectionId);
  const { data: roster, isLoading: loadingStudents, error: rosterError, mutate: reloadRoster } = useSWR<Student[]>(
    gradeId && sectionId ? `/reports/reprint-students?${rosterQuery}` : null,
  );

  const { data: historicalStudents, error: historicalError, isLoading: historicalLoading, mutate: reloadHistorical } = useSWR<Student[]>(
    gradeId ? `/reports/reprint-students?gradeId=${encodeURIComponent(gradeId)}` : null,
  );
  const sections = grades.find(grade => grade.id === gradeId)?.sections ?? [];
  const students = [...(roster ?? [])].sort((a, b) => (a.rollNo ?? Infinity) - (b.rollNo ?? Infinity) || a.name.localeCompare(b.name));
  const selectedStudent = students.find(student => student.id === studentId);
  const terms = exams.filter(exam => !exam.isFinal).sort((a, b) => a.displayOrder - b.displayOrder);
  const visibleStudents = students.filter(student => student.name.toLowerCase().includes(search.trim().toLowerCase()) || String(student.rollNo ?? "").includes(search.trim()));
  const selectedExam = examId === annualReport ? exams.find(exam => exam.isFinal) : terms.find(term => term.id === examId);
  const eligible = !yearsError && !gradesError && !rosterError && !examsError && !!selectedStudent && !!examId &&
    (examId === annualReport ? exams.length > 0 : !!selectedExam);
  const reportPath = eligible ? `/report-card-previews/${examId === annualReport ? `final/${encodeURIComponent(studentId)}/${encodeURIComponent(yearId)}` : `term/${encodeURIComponent(studentId)}/${encodeURIComponent(examId)}`}` : null;
  const paperSize = selectedExam?.paperSize || (examId === annualReport ? "A4" : null);

  const handlePrint = async (mode: "color" | "bw") => {
    if (!reportPath) return;
    setPrinting(true);
    try {
      await printReport(`${reportPath}?mode=${mode}`);
    } catch (err) {
      toast.error(getErrorMessage(err, "Could not print the report card"));
    } finally {
      setPrinting(false);
    }
  };

  return (
    <div>
      <header className="mb-5"><h1>Report cards</h1><p className="mt-1 text-sm text-slate-600">Find a student, preview the report and print or save as PDF.</p></header>
      <div className="card space-y-4 p-4 sm:p-5 mb-5"><h2>Choose report</h2>
        <fieldset disabled={printing} className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <label className="label">
            Academic year
            <select className="input mt-1" value={yearId} onChange={event => {
              setYearChoice(event.target.value); setGradeId(""); setSectionId(""); setStudentId(""); setExamId(""); setSearch("");
            }}>
              <option value="" disabled>{yearsLoading ? "Loading years…" : "Select year"}</option>
              {years.map(year => <option key={year.id} value={year.id}>{year.yearBS} B.S.{year.isActive ? " (Active)" : ""}</option>)}
            </select>
          </label>
          <label className="label">
            Grade
            <select className="input mt-1" value={gradeId} disabled={!grades.length} onChange={event => {
              setGradeId(event.target.value); setSectionId(""); setStudentId(""); setSearch("");
            }}>
              <option value="">{gradesLoading ? "Loading grades…" : "Select grade"}</option>
              {grades.map(grade => <option key={grade.id} value={grade.id}>{grade.name}</option>)}
            </select>
          </label>
          <label className="label">
            Section
            <select className="input mt-1" value={sectionId} disabled={!gradeId} onChange={event => {
              setSectionId(event.target.value); setStudentId(""); setSearch("");
            }}>
              <option value="">Select section</option>
              {sections.map(section => <option key={section.id} value={section.id}>{section.name}</option>)}
              {historicalStudents && historicalStudents.length > 0 && <option value={unknownSection}>Historical records ({historicalStudents.length})</option>}
            </select>
          </label>
          <label className="label">
            Exam
            <select className="input mt-1" value={examId} onChange={event => setExamId(event.target.value)} disabled={!exams.length}>
              <option value="">{examsLoading ? "Loading exams…" : "Select exam"}</option>
              {terms.map(term => <option key={term.id} value={term.id}>{term.name} · {term.paperSize}</option>)}
              {exams.length > 0 && <option value={annualReport}>Final Report (Annual) · {exams.find(exam => exam.isFinal)?.paperSize || "A4"}</option>}
            </select>
          </label>
          <label className="label">
            Find student
            <input className="input mt-1" type="search" value={search} disabled={!students.length} placeholder="Name or roll number" onChange={event => {setSearch(event.target.value); setStudentId("");}}/>
          </label>
          <label className="label">
            Student
            <select className="input mt-1" value={studentId} onChange={event => setStudentId(event.target.value)} disabled={!students.length}>
              <option value="">{loadingStudents ? "Loading students…" : roster && !students.length ? "No students in this selection" : search && !visibleStudents.length ? "No matching students" : "Select student"}</option>
              {visibleStudents.map(student => (
                <option key={student.id} value={student.id}>{student.rollNo == null ? student.name : `Roll ${student.rollNo} · ${student.name}`}</option>
              ))}
            </select>
          </label>
        </fieldset>

        {(yearsError || gradesError || rosterError || examsError || historicalError) && (
          <p role="alert" className="text-sm text-red-700">
            Could not load report card selections.{" "}
            <button className="underline" type="button" onClick={() => {
              if (yearsError) void reloadYears();
              if (gradesError) void reloadGrades();
              if (rosterError) void reloadRoster();
              if (examsError) void reloadExams();
              if (historicalError) void reloadHistorical();
            }}>Retry</button>
          </p>
        )}

        {historicalLoading && <p role="status" className="text-sm text-slate-600">Checking historical records…</p>}
        {sectionId && !loadingStudents && !rosterError && roster && !students.length && <p role="status" className="text-sm text-slate-600">No students in the selected section.</p>}
      </div>

      <section className="card p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-4 mb-4">
          <div><h2>Print preview</h2><p className="mt-1 text-sm text-slate-600">{selectedStudent?.name || "No student selected"}{selectedExam ? ` · ${selectedExam.name}` : examId === annualReport ? " · Annual" : ""}{paperSize ? ` · ${paperSize}` : ""}</p></div>
          <fieldset disabled={!eligible || printing} className="flex flex-wrap items-center gap-2">
            <legend className="sr-only">Print appearance</legend>
            <div className="flex rounded-lg border border-slate-200 p-1">
              {(["color", "bw"] as const).map(value => <button key={value} type="button" aria-pressed={mode === value} onClick={() => setMode(value)} className={`rounded-md px-3 py-2 text-sm font-semibold ${mode === value ? "bg-[#e4f2ee] text-teal-800" : "text-slate-600 hover:bg-[#e4f2ee]"}`}>{value === "color" ? "Color" : "B&W"}</button>)}
            </div>
            <button type="button" onClick={() => void handlePrint(mode)} disabled={!eligible || printing} className="btn-primary"><Printer size={16} aria-hidden="true"/> {printing ? "Preparing…" : `Print${paperSize ? ` ${paperSize}` : ""}`}</button>
          </fieldset>
        </div>
        {reportPath ? <><p className="mb-2 text-sm text-slate-600">Paper size follows the exam setup. Change A4/A5 under Exam Types.</p>{printOptions}<ReportCardPreview key={reportPath} path={reportPath} mode={mode}/></> : <DataState kind="empty" title="Choose a report to preview" detail="Select an academic year, grade, section, exam and student above."/>}
      </section>
    </div>
  );
}
