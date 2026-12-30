"use client";
import { useState } from "react";
import useSWR from "swr";
import { api, getErrorMessage } from "@/lib/api";
import { formatGradeSection } from "@/lib/bsDate";
import { useMyAssignments, type ClassTeacherSection } from "@/hooks/useReferenceData";
import toast from "react-hot-toast";
import { Save } from "lucide-react";

interface Category { id: string; name: string; nameNp?: string }
interface StudentObs { id: string; name: string; rollNo: number; grades: Record<string, string> }

const gradeOptions = ["A+", "A", "B+", "B", "C+", "C", "D+", "D", "E"];

export default function TeacherObservationsPage() {
  const { classTeacherSections: sections, loading } = useMyAssignments();
  const [selectedSection, setSelectedSection] = useState<ClassTeacherSection | null>(null);
  const [selectedExam, setSelectedExam] = useState("");
  const [editedGrades, setEditedGrades] = useState<Record<string, Record<string, string>>>({});
  const [saving, setSaving] = useState(false);

  const { data: examTypesData } = useSWR<{ id: string; name: string }[]>(
    selectedSection ? `/exam-types?academicYearId=${selectedSection.academicYearId}` : null
  );
  const examTypes = examTypesData ?? [];

  // Save posts `editedGrades` under the *currently* selected exam, so grades
  // seeded from a superseded response would be written against the wrong exam.
  // Keying the fetch on the section and exam makes that impossible: a response
  // can only ever populate the selection it was requested for.
  const resultsKey =
    selectedSection && selectedExam
      ? `/observations/results?sectionId=${selectedSection.sectionId}&examTypeId=${selectedExam}`
      : null;
  const { data: results, isLoading: loadingResults } = useSWR<{
    categories: Category[];
    students: StudentObs[];
  }>(resultsKey);
  const categories = results?.categories ?? [];
  const students = results?.students ?? [];

  // The grid is edited in place, so the grades are local state seeded from the
  // fetch. Changing section or exam empties them until that selection's own
  // results arrive.
  //
  // Seeded once per *selection*, not on every change of `results`: SWR hands
  // back a fresh object whenever it revalidates in the background, and reseeding
  // from that would silently discard whatever the teacher had typed since. The
  // state tracks which key the grid currently holds edits for.
  const [seededResultsKey, setSeededKey] = useState<string | null>(null);
  if (seededResultsKey !== resultsKey) {
    if (resultsKey && results) {
      setEditedGrades(Object.fromEntries(results.students.map((student) => [student.id, { ...student.grades }])));
      setSeededKey(resultsKey);
    } else if (seededResultsKey !== null) {
      setEditedGrades({});
      setSeededKey(null);
    }
  }

  const handleSectionSelect = (section: ClassTeacherSection) => {
    setSelectedSection(section);
    setSelectedExam("");
  };

  const handleGradeChange = (studentId: string, categoryId: string, grade: string) => {
    setEditedGrades((prev) => ({
      ...prev,
      [studentId]: {
        ...(prev[studentId] || {}),
        [categoryId]: grade,
      },
    }));
  };

  const handleSave = async () => {
    if (!selectedSection || !selectedExam || loadingResults) return;
    setSaving(true);

    try {
      const entries: { studentId: string; categoryId: string; grade: string }[] = [];

      for (const [studentId, catGrades] of Object.entries(editedGrades)) {
        for (const [categoryId, grade] of Object.entries(catGrades)) {
          if (grade && grade !== "—") {
            entries.push({ studentId, categoryId, grade });
          }
        }
      }

      if (entries.length === 0) {
        toast.error("No grades to save");
        return;
      }

      await api.post("/observations/results/bulk", {
        examTypeId: selectedExam,
        academicYearId: selectedSection.academicYearId,
        entries,
      });

      toast.success(`${entries.length} observations saved`);
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  if (loading) return <div className="card p-8 text-center text-gray-400">Loading...</div>;

  if (sections.length === 0) {
    return (
      <div className="max-w-6xl mx-auto p-4 sm:p-6"><div className="card p-8 text-center text-gray-400">
        You are not assigned as a class teacher for any section.
      </div></div>
    );
  }

  return (
    <div className="max-w-6xl mx-auto p-4 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3 mb-6">
        <div>
          <h1 className="text-2xl font-sans font-bold text-slate-900">Observations</h1>
          <p className="text-sm text-gray-500 mt-1">Grade students on general observation categories</p>
        </div>
        {categories.length > 0 && students.length > 0 && (
          <button onClick={handleSave} disabled={saving || loadingResults} className="btn-primary text-sm shrink-0">
            <Save size={16} /> {saving ? "Saving..." : "Save"}
          </button>
        )}
      </div>

      {/* Section selector */}
      <div className="flex flex-wrap gap-2 mb-4 min-w-0">
        {sections.map((sec) => (
          <button key={sec.sectionId} onClick={() => handleSectionSelect(sec)} aria-pressed={selectedSection?.sectionId === sec.sectionId}
            className={`px-3 py-2 rounded-lg text-sm font-medium transition-colors ${selectedSection?.sectionId === sec.sectionId ? "bg-[#e4f2ee] border border-teal-200 font-semibold text-teal-900" : "bg-white border border-slate-200 text-slate-700 hover:bg-[#e4f2ee]"}`}>
            {formatGradeSection(sec.gradeName, sec.sectionName)}
          </button>
        ))}
      </div>

      {/* Exam selector */}
      {selectedSection && examTypes.length > 0 && (
        <div className="flex flex-wrap gap-2 mb-6">
          {examTypes.map((et) => (
            <button key={et.id} onClick={() => setSelectedExam(et.id)} aria-pressed={selectedExam === et.id}
              className={`px-3 py-2 rounded-lg text-sm font-medium transition-colors ${selectedExam === et.id ? "bg-teal-700 border border-teal-700 text-white font-semibold" : "bg-white border border-slate-200 text-slate-700 hover:bg-[#e4f2ee]"}`}>
              {et.name}
            </button>
          ))}
        </div>
      )}

      {/* Loading the grid — takes priority over the empty state below, which would
          otherwise read as an authoritative "no categories" while the fetch is in flight. */}
      {loadingResults && (
        <div className="card p-8 text-center text-gray-400">Loading...</div>
      )}

      {/* No categories message */}
      {selectedExam && !loadingResults && categories.length === 0 && (
        <div className="card p-8 text-center text-gray-400">
          <p>No observation categories defined for this grade.</p>
          <p className="text-xs mt-1">Ask the admin to set up categories in Admin → Observations.</p>
        </div>
      )}

      {/* Observation grid */}
      {categories.length > 0 && students.length > 0 && (
        <div className="card min-w-0 max-w-full overflow-hidden">
          <div className="overflow-x-auto" role="region" aria-label="Student observation grades" tabIndex={0}>
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-[#edf6f3] text-slate-800 font-semibold">
                <th className="text-left px-3 py-3 w-12">#</th>
                <th className="text-left px-3 py-3 min-w-[124px]">Student</th>
                {categories.map((cat) => (
                  <th key={cat.id} className="text-center px-3 py-3 min-w-[88px]">{cat.name}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {students.map((stu) => (
                <tr key={stu.id} className="border-t border-slate-200 hover:bg-[#e4f2ee] transition-colors">
                  <td className="px-3 py-2.5 text-slate-600 tabular-nums">{stu.rollNo}</td>
                  <td className="px-3 py-2.5 font-medium text-slate-800">{stu.name}</td>
                  {categories.map((cat) => (
                    <td key={cat.id} className="px-2 py-2 text-center">
                      <select
                        value={editedGrades[stu.id]?.[cat.id] || ""}
                        onChange={(e) => handleGradeChange(stu.id, cat.id, e.target.value)}
                        aria-label={`${stu.name}: ${cat.name}`}
                        className="w-[66px] min-h-[36px] px-2 py-1 text-sm border border-slate-300 bg-white text-slate-800 rounded-lg text-center focus:outline-none focus:ring-2 focus:ring-teal-200 focus:border-teal-700"
                      >
                        <option value="">—</option>
                        {gradeOptions.map((g) => (
                          <option key={g} value={g}>{g}</option>
                        ))}
                      </select>
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        </div>
      )}
    </div>
  );
}