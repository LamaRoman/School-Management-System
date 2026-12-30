"use client";
import { useState } from "react";
import useSWR from "swr";
import DataState from "@/components/ui/DataState";
import { formatGradeSection } from "@/lib/bsDate";
import { useReportPrinting } from "./useReportPrinting";
import toast from "react-hot-toast";
import { Printer } from "lucide-react";
import ReportCardPreview from "./ReportCardPreview";

interface ClassTeacherSection {
  assignmentId: string;
  sectionId: string;
  sectionName: string;
  gradeId: string;
  gradeName: string;
  academicYearId: string;
}

interface Student { id: string; name: string; rollNo?: number }
interface ExamType { id: string; name: string; isFinal: boolean; paperSize: string }

// ─── MAIN PAGE ──────────────────────────────────────────

export default function TeacherMyClassPage() {
  const { data: assignments, isLoading: loading, error: assignmentError, mutate: reloadAssignments } = useSWR<{classTeacherSections?: ClassTeacherSection[]}>("/teacher-assignments/my");
  const sections = assignments?.classTeacherSections ?? [];
  const [selectedSection, setSelectedSection] = useState<ClassTeacherSection | null>(null);
  const { data: examTypes = [], isLoading: loadingExams, error: examsError, mutate: reloadExams } = useSWR<ExamType[]>(selectedSection ? `/exam-types?academicYearId=${selectedSection.academicYearId}` : null);
  const { data: students = [], isLoading: loadingStudents, error: studentsError, mutate: reloadStudents } = useSWR<Student[]>(selectedSection ? `/students?sectionId=${selectedSection.sectionId}` : null);
  const [selectedExam, setSelectedExam] = useState<ExamType | null>(null);
  const [selectedStudent, setSelectedStudent] = useState<Student | null>(null);
  const [mode, setMode] = useState<"color" | "bw">("color");
  const [search, setSearch] = useState("");
  const { printReport, printOptions } = useReportPrinting();
  const [printing, setPrinting] = useState(false);

  const handleSectionSelect = (section: ClassTeacherSection | null) => {
    setSelectedSection(section);
    setSelectedExam(null);
    setSelectedStudent(null);
    setSearch("");
  };

  const handleExamSelect = (et: ExamType | null) => {
    setSelectedExam(et);
    setSelectedStudent(null);
  };

  // Teachers always see results (no publish gate), so the card is fetched directly: one
  // request, and the preview itself shows "Loading…" or the reason there is no card.
  const handleStudentSelect = (student: Student) => {
    if (!selectedExam || !selectedSection) return;
    setSelectedStudent(student);
  };

  const printStudentReport = async (printMode: "color" | "bw") => {
    if (!selectedStudent || !selectedExam || !selectedSection || studentsError || examsError) return;
    setPrinting(true);
    try {
      let path: string;
      if (selectedExam.isFinal) {
        path = `/report-card-previews/final/${selectedStudent.id}/${selectedSection.academicYearId}?mode=${printMode}`;
      } else {
        path = `/report-card-previews/term/${selectedStudent.id}/${selectedExam.id}?mode=${printMode}`;
      }

      await printReport(path);
    } catch {
      toast.error("Could not print the report card");
    } finally {
      setPrinting(false);
    }
  };

  const printClassReports = async (printMode: "color" | "bw") => {
    if (!selectedSection || !selectedExam || studentsError || examsError) return;
    setPrinting(true);
    try {
      let path: string;
      if (selectedExam.isFinal) {
        path = `/report-card-previews/class/final/${selectedSection.sectionId}/${selectedSection.academicYearId}?mode=${printMode}`;
      } else {
        path = `/report-card-previews/class/term/${selectedSection.sectionId}/${selectedExam.id}?mode=${printMode}`;
      }

      await printReport(path, {
        section: formatGradeSection(selectedSection.gradeName, selectedSection.sectionName),
        exam: selectedExam.name,
      });
    } catch {
      toast.error("Could not print the class report cards");
    } finally {
      setPrinting(false);
    }
  };

  const filtered = students.filter(student => student.name.toLowerCase().includes(search.trim().toLowerCase()) || String(student.rollNo ?? "").includes(search.trim()));
  const ready = !!selectedSection && !!selectedExam && !loadingStudents && !loadingExams && !studentsError && !examsError;
  const reportPath = ready && selectedStudent && selectedSection && selectedExam
    ? selectedExam.isFinal
      ? `/report-card-previews/final/${selectedStudent.id}/${selectedSection.academicYearId}`
      : `/report-card-previews/term/${selectedStudent.id}/${selectedExam.id}`
    : null;

  return (
    <div className="max-w-6xl mx-auto p-4 sm:p-6">
      <header className="mb-5"><h1>Report cards</h1><p className="mt-1 text-sm text-slate-600">Preview a single student's report or print all reports for your assigned class.</p></header>
      {loading ? <div className="card"><DataState kind="loading" title="Loading assigned classes…"/></div>
        : assignmentError ? <div className="card"><DataState kind="error" title="Could not load your classes" retry={() => void reloadAssignments()}/></div>
        : !sections.length ? <div className="card"><DataState kind="empty" title="No class teacher assignments" detail="Your school administrator can assign a class to you."/></div>
        : <>
          <section className="card p-4 sm:p-5 mb-5">
            <h2 className="mb-4">Choose report</h2>
            <fieldset disabled={printing} className="grid min-w-0 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <label className="label">Class and section<select className="input mt-1" value={selectedSection?.sectionId ?? ""} onChange={event => handleSectionSelect(sections.find(section => section.sectionId === event.target.value) ?? null)}>
                <option value="">Select assigned class</option>{sections.map(section => <option key={section.assignmentId} value={section.sectionId}>{formatGradeSection(section.gradeName, section.sectionName)}</option>)}
              </select></label>
              <label className="label">Exam<select className="input mt-1" value={selectedExam?.id ?? ""} disabled={!examTypes.length || loadingExams} onChange={event => handleExamSelect(examTypes.find(exam => exam.id === event.target.value) ?? null)}>
                <option value="">{loadingExams ? "Loading exams…" : "Select exam"}</option>{examTypes.map(exam => <option key={exam.id} value={exam.id}>{exam.name} · {exam.paperSize}</option>)}
              </select></label>
              <label className="label">Find student<input className="input mt-1" type="search" value={search} placeholder="Name or roll number" disabled={!students.length || !selectedExam || loadingStudents} onChange={event => {setSearch(event.target.value);setSelectedStudent(null);}}/></label>
              <label className="label">Student<select className="input mt-1" value={selectedStudent?.id ?? ""} disabled={!ready || !students.length} onChange={event => {const student = students.find(s => s.id === event.target.value); if (student) handleStudentSelect(student); else setSelectedStudent(null);}}>
                <option value="">{loadingStudents ? "Loading students…" : !filtered.length && selectedSection ? "No matching students" : "Select student"}</option>{filtered.map(student => <option key={student.id} value={student.id}>{student.rollNo != null ? `Roll ${student.rollNo} · ` : ""}{student.name}</option>)}
              </select></label>
            </fieldset>
            {studentsError || examsError ? <DataState kind="error" title="Could not load the class report selections" retry={() => {void reloadStudents();void reloadExams();}}/>
              : selectedSection && (loadingExams || loadingStudents) ? <p role="status" className="mt-3 text-sm text-slate-600">Loading exams and students…</p>
              : selectedSection && !students.length ? <p role="status" className="mt-3 text-sm text-slate-600">No students in this assigned section.</p> : null}
          </section>
          <section className="card p-4 sm:p-5">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-4 mb-4">
              <div><h2>Print preview</h2><p className="mt-1 text-sm text-slate-600">{selectedStudent?.name || (selectedSection ? formatGradeSection(selectedSection.gradeName, selectedSection.sectionName) : "No class selected")}{selectedExam ? ` · ${selectedExam.name} · ${selectedExam.paperSize}` : ""}</p></div>
              <fieldset disabled={!ready || printing || !students.length} className="flex flex-wrap items-center gap-2">
                <legend className="sr-only">Print appearance</legend>
                <div className="flex rounded-lg border border-slate-200 p-1">{(["color", "bw"] as const).map(value => <button key={value} type="button" aria-pressed={mode === value} onClick={() => setMode(value)} className={`rounded-md px-3 py-2 text-sm font-semibold ${mode === value ? "bg-[#e4f2ee] text-teal-800" : "text-slate-600 hover:bg-[#e4f2ee]"}`}>{value === "color" ? "Color" : "B&W"}</button>)}</div>
                {selectedStudent && <button type="button" onClick={() => void printStudentReport(mode)} className="btn-primary"><Printer size={16}/> {printing ? "Preparing…" : `Print ${selectedExam?.paperSize ?? ""}`}</button>}
                <button type="button" onClick={() => void printClassReports(mode)} className={selectedStudent ? "btn-outline" : "btn-primary"}><Printer size={16}/> Print class ({students.length})</button>
              </fieldset>
            </div>
            {ready && <>{printOptions}<p className="mb-2 text-sm text-slate-600">Paper size follows this exam's settings.</p></>}
            {reportPath ? <ReportCardPreview key={reportPath} mode={mode} path={reportPath}/> : <DataState kind="empty" title="Choose a student for preview" detail="You can also print the whole class directly after selecting an exam."/>}
          </section>
        </>}
    </div>
  );
}
