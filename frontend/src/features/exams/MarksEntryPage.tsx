"use client";
import { useState, useEffect } from "react";
import useSWR from "swr";
import { useAuth } from "@/hooks/useAuth";
import { useMyAssignments } from "@/hooks/useReferenceData";
import { api, getErrorMessage } from "@/lib/api";
import { formatGradeSection } from "@/lib/bsDate";
import toast from "react-hot-toast";
import { Save } from "lucide-react";

interface Student { id: string; name: string; rollNo?: number }
interface ExamType { id: string; name: string }
const EMPTY_MARKS: Record<string, MarkEntry> = {};

interface MarkEntry { studentId: string; theoryMarks: number | null; practicalMarks: number | null; isAbsent: boolean }

export default function MarksEntryPage() {
  const { loading: authLoading } = useAuth();
  const { subjectAssignments: myAssignments, loading } = useMyAssignments();
  const { data: examTypesData } = useSWR<ExamType[]>(
    myAssignments.length ? `/exam-types?academicYearId=${myAssignments[0].academicYearId}` : null
  );
  const examTypes = examTypesData ?? [];

  const [selectedAssignment, setSelectedAssignment] = useState("");
  const [selectedExam, setSelectedExam] = useState("");

  // Save is only allowed once the existing marks for the selected class + exam have
  // loaded. If that load failed silently the form would look empty, and saving would
  // overwrite real marks with blanks (or write the previous exam's marks to this one).
  const [loadedStatus, setLoadedStatus] = useState<"loading" | "ready" | "error">("loading");
  const [marks, setMarks] = useState(EMPTY_MARKS);
  const [marksReload, setMarksReload] = useState(0);
  const [saving, setSaving] = useState(false);

  const currentAssignment = myAssignments.find((a) => a.assignmentId === selectedAssignment);

  // Optional subjects must only list students enrolled in that subject.
  const { data: studentData, isLoading: loadingStudents } = useSWR<Student[]>(currentAssignment
    ? `/students?sectionId=${currentAssignment.sectionId}&subjectId=${currentAssignment.subjectId}`
    : null);
  const students = studentData ?? [];
  const marksPath = currentAssignment && selectedExam && studentData?.length
    ? `/marks?sectionId=${currentAssignment.sectionId}&subjectId=${currentAssignment.subjectId}&examTypeId=${selectedExam}`
    : null;

  const [previousRequest, setPreviousRequest] = useState({ marksPath, studentData, marksReload });
  if (marksPath !== previousRequest.marksPath || studentData !== previousRequest.studentData || marksReload !== previousRequest.marksReload) {
    setPreviousRequest({ marksPath, studentData, marksReload });
    setMarks(EMPTY_MARKS);
    setLoadedStatus("loading");
  }
  const marksStatus = marksPath ? loadedStatus : "idle";
  const marksEditable = marksStatus === "ready" && !saving;

  useEffect(() => {
    if (!marksPath || !studentData) return;
    let ignore = false;
    api.get<(Omit<MarkEntry, "studentId"> & { student: { id: string } })[]>(marksPath)
      .then((existing) => {
        if (ignore) return;
        const existingByStudent = new Map(existing.map((mark) => [mark.student.id, mark]));
        const entries: Record<string, MarkEntry> = {};
        for (const student of studentData) {
          const mark = existingByStudent.get(student.id);
          entries[student.id] = {
            studentId: student.id,
            theoryMarks: mark?.theoryMarks ?? null,
            practicalMarks: mark?.practicalMarks ?? null,
            isAbsent: mark?.isAbsent ?? false,
          };
        }
        setMarks(entries);
        setLoadedStatus("ready");
      })
      .catch(() => { if (!ignore) setLoadedStatus("error"); });
    return () => { ignore = true; };
  }, [marksPath, studentData, marksReload]);

  const hasPractical = currentAssignment ? currentAssignment.fullPracticalMarks > 0 : false;

  const updateMark = <K extends Exclude<keyof MarkEntry, "studentId">>(studentId: string, field: K, value: MarkEntry[K]) => {
    if (!marksEditable) return;
    setMarks((prev) => ({
      ...prev,
      [studentId]: { ...prev[studentId], [field]: value },
    }));
  };

  const handleSave = async () => {
    if (!currentAssignment || !selectedExam || !marksEditable) return;
    setSaving(true);
    try {
      // Validate marks don't exceed full marks
      const overTheory = Object.values(marks).filter(m =>
        !m.isAbsent && m.theoryMarks !== null && currentAssignment &&
        m.theoryMarks > currentAssignment.fullTheoryMarks
      );
      const overPractical = Object.values(marks).filter(m =>
        !m.isAbsent && m.practicalMarks !== null && currentAssignment &&
        m.practicalMarks > currentAssignment.fullPracticalMarks
      );
      if (overTheory.length > 0) {
        toast.error(`Theory marks exceed full marks (${currentAssignment?.fullTheoryMarks}) for ${overTheory.length} student(s)`);
        setSaving(false);
        return;
      }
      if (overPractical.length > 0) {
        toast.error(`Practical marks exceed full marks (${currentAssignment?.fullPracticalMarks}) for ${overPractical.length} student(s)`);
        setSaving(false);
        return;
      }

      const marksArray = Object.values(marks).map((m) => ({
        studentId: m.studentId,
        theoryMarks: m.isAbsent ? null : m.theoryMarks,
        practicalMarks: m.isAbsent ? null : m.practicalMarks,
        isAbsent: m.isAbsent,
      }));
      await api.post("/marks/bulk", {
        subjectId: currentAssignment.subjectId,
        examTypeId: selectedExam,
        academicYearId: currentAssignment.academicYearId,
        marks: marksArray,
      });
      toast.success("Marks saved successfully");
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally { setSaving(false); }
  };

  const allSelected = selectedAssignment && selectedExam;

  if (authLoading || loading) {
    return (
      <div className="max-w-6xl mx-auto p-4 sm:p-6">
        <div className="card p-8 text-center text-gray-400">Loading your assignments...</div>
      </div>
    );
  }

  if (myAssignments.length === 0) {
    return (
      <div className="max-w-6xl mx-auto p-4 sm:p-6">
        <div className="mb-6">
          <h1 className="text-2xl font-display font-bold text-primary">Marks Entry</h1>
        </div>
        <div className="card p-8 text-center text-gray-400">
          No subject assignments found. Contact admin to assign you to sections and subjects.
        </div>
      </div>
    );
  }

  // Group assignments by grade for display
  const groupedByGrade = myAssignments.reduce<Record<string, typeof myAssignments>>((acc, a) => {
    const key = formatGradeSection(a.gradeName, a.sectionName);
    if (!acc[key]) acc[key] = [];
    acc[key].push(a);
    return acc;
  }, {});

  return (
    <div className="max-w-6xl mx-auto p-4 sm:p-6">
      <div className="mb-6">
        <h1 className="text-2xl font-display font-bold text-primary">Marks Entry</h1>
        <p className="text-sm text-gray-500 mt-1">Enter marks for your assigned subjects</p>
      </div>

      {/* Selectors */}
      <div className="card p-5 mb-6">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="label">Class & Subject</label>
            <select className="input" disabled={saving} value={selectedAssignment} onChange={(e) => setSelectedAssignment(e.target.value)}>
              <option value="">Select Class & Subject</option>
              {Object.entries(groupedByGrade).map(([group, items]) => (
                <optgroup key={group} label={group}>
                  {items.map((a) => (
                    <option key={a.assignmentId} value={a.assignmentId}>
                      {a.subjectName}{a.isTemporary ? " (Temporary)" : ""}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </div>
          <div>
            <label className="label">Exam</label>
            <select className="input" disabled={saving} value={selectedExam} onChange={(e) => setSelectedExam(e.target.value)}>
              <option value="">Select Exam</option>
              {examTypes.map((e) => (
                <option key={e.id} value={e.id}>{e.name}</option>
              ))}
            </select>
          </div>
        </div>
        {currentAssignment && (
          <div className="mt-3 text-sm text-gray-500">
            {formatGradeSection(currentAssignment.gradeName, currentAssignment.sectionName)} · {currentAssignment.subjectName}: Theory ({currentAssignment.fullTheoryMarks})
            {hasPractical && ` + Practical (${currentAssignment.fullPracticalMarks})`}
            {" "}= Full Marks ({currentAssignment.fullTheoryMarks + currentAssignment.fullPracticalMarks})
            {currentAssignment.isTemporary && (
              <span className="ml-2 text-xs text-amber-700 bg-amber-100 px-2 py-0.5 rounded-full">Temporary Access</span>
            )}
          </div>
        )}
      </div>

      {allSelected && students.length > 0 && (
        <>
          <div className="sticky top-0 z-10 -mx-4 px-4 py-2 mb-2 bg-surface flex items-center justify-between sm:-mx-6 sm:px-6 md:static md:mx-0 md:px-0 md:py-0 md:mb-4">
            <div className="text-sm text-gray-500">
              {students.length} students
            </div>
            <button onClick={handleSave} disabled={!marksEditable} className="btn-primary">
              <Save size={16} /> {saving ? "Saving..." : "Save Marks"}
            </button>
          </div>

          {marksStatus === "loading" && <p role="status" className="mb-3 text-sm text-slate-600">Loading existing marks… Editing is available once they are ready.</p>}

          {marksStatus === "error" && (
            <div className="card p-4 mb-4 border-red-200 bg-red-50 text-sm text-red-700 flex items-center justify-between gap-3">
              <span>Couldn&apos;t load the existing marks. Saving is switched off so nothing already entered is overwritten.</span>
              <button onClick={() => setMarksReload((n) => n + 1)} className="btn-outline text-xs shrink-0">Retry</button>
            </div>
          )}

          {/* Mobile: one card per student (the table needs ~500px). */}
          <div className={`md:hidden space-y-2${marksStatus !== "ready" ? " opacity-50 pointer-events-none" : ""}`}>
            {students.map((s) => {
              const m = marks[s.id] || { studentId: s.id, theoryMarks: null, practicalMarks: null, isAbsent: false };
              const total = (m.theoryMarks || 0) + (m.practicalMarks || 0);
              const over = (v: number | null, full?: number) => !m.isAbsent && v !== null && full !== undefined && v > full;
              const inputCls = (bad: boolean) => `input w-full text-center py-2 ${bad ? "border-red-400 bg-red-50 focus:ring-red-300" : ""}`;
              return (
                <div key={s.id} className={`card p-3 ${m.isAbsent ? "bg-red-50/50" : ""}`}>
                  <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <span className="text-xs text-gray-400 mr-2">{s.rollNo || "—"}</span>
                      <span className="font-medium text-gray-700">{s.name}</span>
                    </div>
                    <label className="flex items-center gap-2 text-xs text-gray-500 shrink-0 py-1 pl-2 cursor-pointer">
                      <input type="checkbox" checked={m.isAbsent} disabled={!marksEditable} className="rounded h-5 w-5"
                        onChange={(e) => updateMark(s.id, "isAbsent", e.target.checked)} />
                      Absent
                    </label>
                  </div>
                  <div className="mt-2 flex items-end gap-2">
                    <div className="flex-1">
                      <label className="text-[11px] text-gray-500">Theory (/{currentAssignment?.fullTheoryMarks})</label>
                      <input type="number" inputMode="decimal" min={0} max={currentAssignment?.fullTheoryMarks}
                        className={inputCls(over(m.theoryMarks, currentAssignment?.fullTheoryMarks))}
                        value={m.theoryMarks ?? ""} disabled={!marksEditable || m.isAbsent}
                        onChange={(e) => updateMark(s.id, "theoryMarks", e.target.value ? parseFloat(e.target.value) : null)} />
                    </div>
                    {hasPractical && (
                      <div className="flex-1">
                        <label className="text-[11px] text-gray-500">Practical (/{currentAssignment?.fullPracticalMarks})</label>
                        <input type="number" inputMode="decimal" min={0} max={currentAssignment?.fullPracticalMarks}
                          className={inputCls(over(m.practicalMarks, currentAssignment?.fullPracticalMarks))}
                          value={m.practicalMarks ?? ""} disabled={!marksEditable || m.isAbsent}
                          onChange={(e) => updateMark(s.id, "practicalMarks", e.target.value ? parseFloat(e.target.value) : null)} />
                      </div>
                    )}
                    <div className="w-14 text-center">
                      <div className="text-[11px] text-gray-500">Total</div>
                      <div className="py-2 font-semibold text-primary">{m.isAbsent ? "—" : total || "—"}</div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          <div className={`card overflow-hidden hidden md:block${marksStatus !== "ready" ? " opacity-50 pointer-events-none" : ""}`}>
            <table className="w-full text-sm">
              <thead>
                <tr className="table-header">
                  <th className="text-left px-4 py-3 w-12">Roll</th>
                  <th className="text-left px-4 py-3">Student Name</th>
                  <th className="text-center px-4 py-3 w-28">Theory (/{currentAssignment?.fullTheoryMarks})</th>
                  {hasPractical && <th className="text-center px-4 py-3 w-28">Practical (/{currentAssignment?.fullPracticalMarks})</th>}
                  <th className="text-center px-4 py-3 w-20">Total</th>
                  <th className="text-center px-4 py-3 w-20">Absent</th>
                </tr>
              </thead>
              <tbody>
                {students.map((s) => {
                  const m = marks[s.id] || { studentId: s.id, theoryMarks: null, practicalMarks: null, isAbsent: false };
                  const total = (m.theoryMarks || 0) + (m.practicalMarks || 0);
                  return (
                    <tr key={s.id} className={`border-t border-gray-100 ${m.isAbsent ? "bg-red-50/50" : "hover:bg-surface"} transition-colors`}>
                      <td className="px-4 py-2 text-gray-400">{s.rollNo || "—"}</td>
                      <td className="px-4 py-2 font-medium text-gray-700">{s.name}</td>
                      <td className="px-4 py-2 text-center">
                        <input
                          type="number" min={0} max={currentAssignment?.fullTheoryMarks}
                          className={`input w-20 text-center py-1 mx-auto ${!m.isAbsent && m.theoryMarks !== null && currentAssignment && m.theoryMarks > currentAssignment.fullTheoryMarks ? "border-red-400 bg-red-50 focus:ring-red-300" : ""}`}
                          value={m.theoryMarks ?? ""}
                          disabled={!marksEditable || m.isAbsent}
                          onChange={(e) => updateMark(s.id, "theoryMarks", e.target.value ? parseFloat(e.target.value) : null)}
                        />
                      </td>
                      {hasPractical && (
                        <td className="px-4 py-2 text-center">
                          <input
                            type="number" min={0} max={currentAssignment?.fullPracticalMarks}
                            className={`input w-20 text-center py-1 mx-auto ${!m.isAbsent && m.practicalMarks !== null && currentAssignment && m.practicalMarks > currentAssignment.fullPracticalMarks ? "border-red-400 bg-red-50 focus:ring-red-300" : ""}`}
                            value={m.practicalMarks ?? ""}
                            disabled={!marksEditable || m.isAbsent}
                            onChange={(e) => updateMark(s.id, "practicalMarks", e.target.value ? parseFloat(e.target.value) : null)}
                          />
                        </td>
                      )}
                      <td className="px-4 py-2 text-center font-semibold text-primary">
                        {m.isAbsent ? "—" : total || "—"}
                      </td>
                      <td className="px-4 py-2 text-center">
                        <input type="checkbox" checked={m.isAbsent} disabled={!marksEditable}
                          onChange={(e) => updateMark(s.id, "isAbsent", e.target.checked)}
                          className="rounded cursor-pointer"
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}

      {allSelected && students.length === 0 && (
        <div className="card p-8 text-center text-gray-400">{loadingStudents ? "Loading students…" : "No students in this section"}</div>
      )}
    </div>
  );
}
