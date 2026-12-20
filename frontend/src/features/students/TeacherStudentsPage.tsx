"use client";
import { useState } from "react";
import useSWR from "swr";
import { api, getErrorMessage } from "@/lib/api";
import { useMyAssignments, type ClassTeacherSection } from "@/hooks/useReferenceData";
import { formatGradeSection } from "@/lib/bsDate";
import toast from "react-hot-toast";
import { Save, X, Hash } from "lucide-react";

interface Student {
  id: string;
  name: string;
  nameNp?: string;
  dateOfBirth?: string;
  rollNo?: number | null;
  gender?: string;
  fatherName?: string;
  motherName?: string;
  guardianName?: string;
  guardianPhone?: string;
  address?: string;
}

export default function TeacherStudentsPage() {
  const { classTeacherSections: sections, loading } = useMyAssignments();
  const [selectedSection, setSelectedSection] = useState<ClassTeacherSection | null>(null);
  const [saving, setSaving] = useState(false);

  // Roll assignment posts the *currently* selected sectionId with roll numbers
  // derived from this roster, so the roster has to belong to that section.
  // Keyed by section, it cannot be anything else.
  const {
    data: studentsData,
    isLoading: loadingStudents,
    mutate: fetchStudents,
  } = useSWR<Student[]>(
    selectedSection ? `/students?sectionId=${selectedSection.sectionId}` : null
  );
  const students = studentsData ?? [];

  // Edit student
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editData, setEditData] = useState<Partial<Student>>({});

  // Roll number assignment
  const [showRolls, setShowRolls] = useState(false);
  const [rollAssignments, setRollAssignments] = useState<Record<string, number>>({});

  const handleSectionSelect = (section: ClassTeacherSection) => {
    setSelectedSection(section);
    setEditingId(null);
    setShowRolls(false);
  };

  // Edit student
  const handleStartEdit = (student: Student) => {
    setEditingId(student.id);
    setEditData({
      name: student.name,
      nameNp: student.nameNp || "",
      dateOfBirth: student.dateOfBirth || "",
      gender: student.gender || "",
      fatherName: student.fatherName || "",
      motherName: student.motherName || "",
      guardianName: student.guardianName || "",
      guardianPhone: student.guardianPhone || "",
      address: student.address || "",
    });
  };

  const handleSaveEdit = async () => {
    if (!editingId || !selectedSection) return;
    setSaving(true);
    try {
      await api.put(`/students/${editingId}`, {
        name: editData.name?.trim(),
        nameNp: editData.nameNp?.trim() || undefined,
        dateOfBirth: editData.dateOfBirth || undefined,
        gender: editData.gender || undefined,
        fatherName: editData.fatherName?.trim() || undefined,
        motherName: editData.motherName?.trim() || undefined,
        guardianName: editData.guardianName?.trim() || undefined,
        guardianPhone: editData.guardianPhone?.trim() || undefined,
        address: editData.address?.trim() || undefined,
      });
      toast.success("Student updated");
      setEditingId(null);
      await fetchStudents();
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally { setSaving(false); }
  };

  // Roll number assignment
  const handleOpenRolls = () => {
    setShowRolls(true);
    setEditingId(null);
    const initial: Record<string, number> = {};
    students.forEach((s, i) => {
      initial[s.id] = s.rollNo || i + 1;
    });
    setRollAssignments(initial);
  };

  const handleAutoAssign = () => {
    const sorted = [...students].sort((a, b) => (a.name || "").localeCompare(b.name || ""));
    const auto: Record<string, number> = {};
    sorted.forEach((s, i) => {
      auto[s.id] = i + 1;
    });
    setRollAssignments(auto);
  };

  const handleSaveRolls = async () => {
    if (!selectedSection || loadingStudents) return;
    const assignments = Object.entries(rollAssignments)
      .filter(([, rollNo]) => rollNo > 0)
      .map(([studentId, rollNo]) => ({ studentId, rollNo }));

    if (assignments.length === 0) {
      toast.error("No roll numbers to assign");
      return;
    }

    setSaving(true);
    try {
      await api.post("/students/assign-rolls", {
        sectionId: selectedSection.sectionId,
        assignments,
      });
      toast.success("Roll numbers assigned");
      setShowRolls(false);
      await fetchStudents();
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally { setSaving(false); }
  };

  if (loading) return <div className="card p-8 text-center text-gray-400">Loading...</div>;

  if (sections.length === 0) {
    return <div className="max-w-6xl mx-auto p-4 sm:p-6"><div className="card p-8 text-center text-gray-400">You are not assigned as a class teacher for any section.</div></div>;
  }

  return (
    <div className="max-w-6xl mx-auto p-4 sm:p-6">
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-xl font-display font-bold text-primary">My Students</h1>
          <p className="text-sm text-gray-500 mt-1">View, edit, and assign roll numbers to students in your section</p>
        </div>
      </div>

      {/* Section selector */}
      <div className="flex flex-wrap gap-2 mb-4">
        {sections.map((sec) => (
          <button key={sec.sectionId} onClick={() => handleSectionSelect(sec)}
            className={`px-3 py-1.5 rounded-lg text-sm font-medium transition-all ${selectedSection?.sectionId === sec.sectionId ? "bg-primary text-white" : "bg-white border border-gray-200 text-gray-600 hover:border-primary"}`}>
            {formatGradeSection(sec.gradeName, sec.sectionName)}
          </button>
        ))}
      </div>

      {selectedSection && (
        <>
          {/* Action buttons */}
          <div className="flex gap-2 mb-4">
            <button onClick={handleOpenRolls} disabled={loadingStudents}
              className={`btn-${showRolls ? "primary" : "outline"} text-xs`}>
              <Hash size={14} /> Assign Roll Numbers
            </button>
          </div>

          {/* Roll number assignment mode */}
          {showRolls && (
            <div className="card p-4 mb-4">
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-sm font-semibold text-primary">Assign Roll Numbers</h3>
                <div className="flex gap-2">
                  <button onClick={handleAutoAssign} className="btn-ghost text-xs">Auto (A-Z)</button>
                  <button onClick={() => setShowRolls(false)} className="text-gray-400 hover:text-gray-600"><X size={16} /></button>
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 mb-3">
                {students.map((stu) => (
                  <div key={stu.id} className="flex items-center gap-2">
                    <input
                      type="number"
                      min={1}
                      value={rollAssignments[stu.id] || ""}
                      onChange={(e) => setRollAssignments({ ...rollAssignments, [stu.id]: parseInt(e.target.value) || 0 })}
                      className="w-16 text-sm sm:text-xs px-2 py-1.5 border border-gray-200 rounded text-center focus:outline-none focus:ring-1 focus:ring-primary/30"
                    />
                    <span className="text-sm sm:text-xs text-gray-700 truncate">{stu.name}</span>
                  </div>
                ))}
              </div>
              <div className="flex justify-end">
                <button onClick={handleSaveRolls} disabled={saving} className="btn-primary text-xs">
                  <Save size={14} /> {saving ? "Saving..." : "Save Roll Numbers"}
                </button>
              </div>
            </div>
          )}

          {/* Student list */}
          <div className="card overflow-hidden">
            <div className="px-5 py-3 border-b border-gray-100 text-sm font-semibold text-primary">
              {formatGradeSection(selectedSection.gradeName, selectedSection.sectionName)} ({students.length} students)
            </div>
            {/* Mobile: one card per student; inline edit stacks its fields. */}
            <div className="md:hidden divide-y divide-gray-100">
              {loadingStudents && <div className="px-4 py-8 text-center text-gray-400">Loading...</div>}
              {!loadingStudents && students.length === 0 && (
                <div className="px-4 py-8 text-center text-gray-400">No students in this section yet. Students are added by the admin office.</div>
              )}
              {students.map((stu) => editingId === stu.id ? (
                <div key={stu.id} className="p-4 space-y-2 bg-surface">
                  <div className="text-xs text-gray-400">Roll {stu.rollNo || "—"}</div>
                  <input className="input" placeholder="Name" value={editData.name || ""} onChange={(e) => setEditData({ ...editData, name: e.target.value })} />
                  <input className="input" placeholder="Date of birth" value={editData.dateOfBirth || ""} onChange={(e) => setEditData({ ...editData, dateOfBirth: e.target.value })} />
                  <select className="input" value={editData.gender || ""} onChange={(e) => setEditData({ ...editData, gender: e.target.value })}>
                    <option value="">Gender —</option>
                    <option value="Male">Male</option>
                    <option value="Female">Female</option>
                    <option value="Other">Other</option>
                  </select>
                  <input className="input" placeholder="Guardian name" value={editData.guardianName || ""} onChange={(e) => setEditData({ ...editData, guardianName: e.target.value })} />
                  <input className="input" type="tel" inputMode="tel" placeholder="Guardian phone" value={editData.guardianPhone || ""} onChange={(e) => setEditData({ ...editData, guardianPhone: e.target.value })} />
                  <div className="flex justify-end gap-2 pt-1">
                    <button onClick={() => setEditingId(null)} className="btn-ghost text-sm py-2 px-3">Cancel</button>
                    <button onClick={handleSaveEdit} disabled={saving} className="btn-primary text-sm py-2 px-3"><Save size={14} /> Save</button>
                  </div>
                </div>
              ) : (
                <div key={stu.id} className="p-3 flex items-center gap-3">
                  <div className="w-10 h-10 rounded-full bg-primary/10 flex items-center justify-center shrink-0">
                    <span className="text-sm font-bold text-primary">{stu.rollNo || "—"}</span>
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="font-medium text-primary">{stu.name}</div>
                    {stu.nameNp && <div className="text-xs text-gray-400">{stu.nameNp}</div>}
                    <div className="text-xs text-gray-500 mt-0.5">
                      {[stu.gender, stu.dateOfBirth, stu.guardianName, stu.guardianPhone].filter(Boolean).join(" · ") || "—"}
                    </div>
                  </div>
                  <button onClick={() => handleStartEdit(stu)} className="text-sm text-primary font-medium px-3 py-2 shrink-0">Edit</button>
                </div>
              ))}
            </div>

            <table className="w-full text-sm hidden md:table">
              <thead>
                <tr className="table-header">
                  <th className="text-left px-4 py-2">Roll</th>
                  <th className="text-left px-4 py-2">Name</th>
                  <th className="text-left px-4 py-2">DOB</th>
                  <th className="text-left px-4 py-2">Gender</th>
                  <th className="text-left px-4 py-2">Guardian</th>
                  <th className="text-left px-4 py-2">Phone</th>
                  <th className="text-right px-4 py-2">Actions</th>
                </tr>
              </thead>
              <tbody>
                {students.map((stu) => (
                  <tr key={stu.id} className="border-t border-gray-100 hover:bg-surface transition-colors">
                    {editingId === stu.id ? (
                      <>
                        <td className="px-4 py-2 text-gray-400">{stu.rollNo || "—"}</td>
                        <td className="px-4 py-2">
                          <input className="input text-xs py-1" value={editData.name || ""} onChange={(e) => setEditData({ ...editData, name: e.target.value })} />
                        </td>
                        <td className="px-4 py-2">
                          <input className="input text-xs py-1" value={editData.dateOfBirth || ""} onChange={(e) => setEditData({ ...editData, dateOfBirth: e.target.value })} />
                        </td>
                        <td className="px-4 py-2">
                          <select className="input text-xs py-1" value={editData.gender || ""} onChange={(e) => setEditData({ ...editData, gender: e.target.value })}>
                            <option value="">—</option>
                            <option value="Male">Male</option>
                            <option value="Female">Female</option>
                            <option value="Other">Other</option>
                          </select>
                        </td>
                        <td className="px-4 py-2">
                          <input className="input text-xs py-1" value={editData.guardianName || ""} onChange={(e) => setEditData({ ...editData, guardianName: e.target.value })} />
                        </td>
                        <td className="px-4 py-2">
                          <input className="input text-xs py-1" value={editData.guardianPhone || ""} onChange={(e) => setEditData({ ...editData, guardianPhone: e.target.value })} />
                        </td>
                        <td className="px-4 py-2 text-right">
                          <div className="flex justify-end gap-1">
                            <button onClick={handleSaveEdit} disabled={saving} className="btn-primary text-xs py-1 px-2">
                              <Save size={12} /> Save
                            </button>
                            <button onClick={() => setEditingId(null)} className="btn-ghost text-xs py-1 px-2">Cancel</button>
                          </div>
                        </td>
                      </>
                    ) : (
                      <>
                        <td className="px-4 py-2 text-gray-400">{stu.rollNo || "—"}</td>
                        <td className="px-4 py-2">
                          <span className="font-medium text-primary">{stu.name}</span>
                          {stu.nameNp && <span className="text-xs text-gray-400 ml-1">({stu.nameNp})</span>}
                        </td>
                        <td className="px-4 py-2 text-gray-500">{stu.dateOfBirth || "—"}</td>
                        <td className="px-4 py-2 text-gray-500">{stu.gender || "—"}</td>
                        <td className="px-4 py-2 text-gray-500">{stu.guardianName || "—"}</td>
                        <td className="px-4 py-2 text-gray-500">{stu.guardianPhone || "—"}</td>
                        <td className="px-4 py-2 text-right">
                          <button onClick={() => handleStartEdit(stu)} className="text-xs text-primary hover:underline">Edit</button>
                        </td>
                      </>
                    )}
                  </tr>
                ))}
                {loadingStudents && (
                  <tr>
                    <td colSpan={7} className="px-4 py-8 text-center text-gray-400">Loading...</td>
                  </tr>
                )}
                {!loadingStudents && students.length === 0 && (
                  <tr>
                    <td colSpan={7} className="px-4 py-8 text-center text-gray-400">No students in this section yet. Students are added by the admin office.</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}