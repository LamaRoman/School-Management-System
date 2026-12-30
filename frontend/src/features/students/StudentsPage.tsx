"use client";
import DataState from "@/components/ui/DataState";
import { useState, useRef } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import useSWR from "swr";
import StudentPhotoPicker from "./photos/StudentPhotoPicker";
import { api, getErrorMessage } from "@/lib/api";
import { useGrades } from "@/hooks/useReferenceData";
import toast from "react-hot-toast";
import { Trash2, Edit2, X, Save, Search, UserPlus, UserMinus, RotateCcw } from "lucide-react";
import BSDatePicker from "@/components/ui/BSDatePicker";
import { useConfirm } from "@/components/ui/ConfirmDialog";

interface Student {
  id: string; name: string; nameNp?: string; rollNo?: number;
  dateOfBirth?: string; gender?: string; fatherName?: string; motherName?: string;
  guardianPhone?: string; address?: string; isActive: boolean;
  section: { name: string; grade: { name: string } };
}

// `photo` is undefined until the existing photo has been loaded for an edit, so a
// save that happens before then omits the field and leaves the stored photo alone.
const emptyForm = { name: "", nameNp: "", rollNo: undefined as number | undefined, dateOfBirth: "", gender: "", fatherName: "", motherName: "", guardianPhone: "", address: "", sectionId: "", photo: "" as string | undefined };

export default function StudentsPage() {
  const confirm = useConfirm();
  const router = useRouter();
  const { grades, loading: loadingGrades, error: gradesError, retry: reloadGrades } = useGrades();
  const [pickedSection, setPickedSection] = useState("");
  const [pickedGrade, setPickedGrade] = useState("");
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState(emptyForm);
  const [photoChanged, setPhotoChanged] = useState(false);
  const [readingPhoto, setReadingPhoto] = useState(false);
  const photoVersion = useRef(0);
  const [editId, setEditId] = useState<string | null>(null);
  const editIdRef = useRef<string | null>(null);
  const [search, setSearch] = useState("");
  const [saving, setSaving] = useState(false);
  // Deactivated students are hidden from every list; this is the one place to find them
  // again — to reactivate, or to delete permanently.
  const [showDeactivated, setShowDeactivated] = useState(false);

  // Nothing is selected until the grade list arrives, so the first grade and
  // its first section are the default rather than something an effect writes
  // back into state after the first render.
  const selectedGrade = pickedGrade || grades[0]?.id || "";
  const currentGrade = grades.find((g) => g.id === selectedGrade);
  const sections = currentGrade?.sections ?? [];
  const selectedSection = pickedSection || sections[0]?.id || "";

  // Keyed by section, so a slow response for the section the user just left
  // lands in that section's cache entry and never overwrites this one.
  const {
    data: studentsData,
    isLoading: loadingStudents,
    error: studentsError,
    mutate: reloadStudents,
  } = useSWR<Student[]>(
    selectedSection ? `/students?sectionId=${selectedSection}${showDeactivated ? "&status=deactivated" : ""}` : null
  );
  const students = studentsData ?? [];

  const handleGradeChange = (gId: string) => {
    setPickedGrade(gId);
    setPickedSection(grades.find((g) => g.id === gId)?.sections[0]?.id ?? "");
  };

  // Students are only created through Admissions now (W3e) — this form is
  // reachable solely via startEdit, so editId is always set here.
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving || readingPhoto || !editId) return;
    setSaving(true);
    try {
      const payload = { ...form, photo: photoChanged ? form.photo : undefined, sectionId: selectedSection, rollNo: form.rollNo || undefined };
      await api.put(`/students/${editId}`, payload);
      toast.success("Student updated");
      setShowForm(false); setEditId(null); editIdRef.current = null; setForm(emptyForm);
      reloadStudents();
    } catch (err) { toast.error(getErrorMessage(err)); } finally { setSaving(false); }
  };

  const startEdit = async (s: Student) => {
    const version = ++photoVersion.current;
    setPhotoChanged(false);
    setReadingPhoto(false);
    setForm({ name: s.name, nameNp: s.nameNp || "", rollNo: s.rollNo, dateOfBirth: s.dateOfBirth || "", gender: s.gender || "", fatherName: s.fatherName || "", motherName: s.motherName || "", guardianPhone: s.guardianPhone || "", address: s.address || "", sectionId: selectedSection, photo: undefined });
    setEditId(s.id); setShowForm(true);
    editIdRef.current = s.id;
    try {
      const full = await api.get<{ photo?: string }>(`/students/${s.id}`);
      if (editIdRef.current !== s.id || version !== photoVersion.current) return;
      setForm(f => f.photo === undefined ? { ...f, photo: full.photo || "" } : f);
    } catch { /* leave photo undefined so a save doesn't clear it */ }
  };

  const handleDelete = async (id: string) => {
    if (!await confirm({ title: "Deactivate student", message: "The student will be deactivated and will not appear in active lists.", confirmLabel: "Deactivate", variant: "warning" })) return;
    try { await api.delete(`/students/${id}`); toast.success("Student deactivated"); reloadStudents(); } catch (err) { toast.error(getErrorMessage(err)); }
  };

  const handleReactivate = async (s: Student) => {
    try { await api.put(`/students/${s.id}`, { isActive: true }); toast.success(`${s.name} reactivated`); reloadStudents(); } catch (err) { toast.error(getErrorMessage(err)); }
  };

  // Irreversible. Says what will be erased, with this student's numbers, and needs the
  // phrase typed; the server checks the phrase and that the student is deactivated too.
  const handlePermanentDelete = async (s: Student) => {
    let impact: { marks: number; attendanceDays: number; feePayments: number; feeAmount: number; parentPaymentProofs?: number };
    try { impact = await api.get(`/students/${s.id}/delete-impact`); } catch (err) { toast.error(getErrorMessage(err)); return; }
    if ((impact.parentPaymentProofs ?? 0) > 0) { toast.error("This student has parent payment evidence and must remain deactivated to preserve the financial audit trail."); return; }
    if (impact.feePayments > 0) {
      toast.error("This student has fee history and must remain deactivated to preserve their receipts.");
      return;
    }
    const lines = [
      `${s.name} and everything attached will be erased for good:`,
      `• ${impact.marks} marks, ${impact.attendanceDays} days of attendance, report cards`,
      "This cannot be undone.",
    ];
    if (!await confirm({ title: "Delete permanently", message: lines.join("\n"), confirmLabel: "Delete permanently", variant: "danger", typeToConfirm: "delete permanently" })) return;
    try {
      await api.delete(`/students/${s.id}/permanent`, { confirm: "delete permanently" });
      toast.success(`${s.name} permanently deleted`);
      reloadStudents();
    } catch (err) { toast.error(getErrorMessage(err)); }
  };

  const rowActions = (s: Student, size: number, pad: string) =>
    showDeactivated ? (
      <>
        <button title="Reactivate" aria-label="Reactivate student" onClick={(e) => { e.stopPropagation(); handleReactivate(s); }} className={`${pad} hover:bg-emerald-50 rounded-lg text-gray-400 hover:text-emerald-600`}><RotateCcw size={size} /></button>
        <button title="Delete permanently" aria-label="Delete student permanently" onClick={(e) => { e.stopPropagation(); handlePermanentDelete(s); }} className={`${pad} hover:bg-red-50 rounded-lg text-gray-400 hover:text-red-600`}><Trash2 size={size} /></button>
      </>
    ) : (
      <>
        <button title="Edit" aria-label="Edit student" onClick={(e) => { e.stopPropagation(); startEdit(s); }} className={`${pad} hover:bg-blue-50 rounded-lg text-gray-400 hover:text-blue-600`}><Edit2 size={size} /></button>
        <button title="Deactivate" aria-label="Deactivate student" onClick={(e) => { e.stopPropagation(); handleDelete(s.id); }} className={`${pad} hover:bg-amber-50 rounded-lg text-gray-400 hover:text-amber-600`}><UserMinus size={size} /></button>
      </>
    );

  const filtered = students.filter((s) => s.name.toLowerCase().includes(search.trim().toLowerCase()) || String(s.rollNo ?? "").includes(search.trim()));
  const emptyMessage = search.trim() && students.length ? "No students match your search" : selectedSection ? (showDeactivated ? "No deactivated students in this section" : "No students in this section") : "Select a grade and section";
  const state = gradesError || studentsError ? <DataState kind="error" title="Could not load student records" detail="Try again. This does not mean the class has no students." retry={() => {reloadGrades(); if (studentsError) void reloadStudents();}}/>
    : loadingGrades || loadingStudents ? <DataState kind="loading" title="Loading students…"/>
    : <DataState kind="empty" title={emptyMessage} detail={search.trim() && students.length ? "Try a different name or roll number." : undefined}/>;

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-3 mb-6">
        <div>
          <h1 className="text-2xl font-display font-bold text-primary">Students</h1>
          <p className="text-sm text-gray-500 mt-1">Manage student records by class and section</p>
        </div>
        <div className="flex items-center gap-3">
          {selectedSection && !loadingGrades && !loadingStudents && !studentsError && !gradesError && (
            <span className="text-sm text-gray-500">
              {filtered.length} student{filtered.length !== 1 ? "s" : ""}
              {search && students.length !== filtered.length ? ` of ${students.length}` : ""}
            </span>
          )}
          <Link href="/admin/admissions" className="btn-primary">
            <UserPlus size={16} /> Admissions
          </Link>
        </div>
      </div>

      {/* Grade + Section selector */}
      <section aria-label="Choose grade and section" className="card grid gap-4 p-4 mb-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <div>
        <p className="mb-2 text-sm font-semibold text-slate-700">Grade</p>
        <div className="flex gap-2 flex-wrap">
          {grades.map((g) => (
            <button key={g.id} aria-pressed={selectedGrade === g.id} onClick={() => handleGradeChange(g.id)}
              className={`px-3 py-1.5 rounded-lg text-sm font-medium transition-all ${selectedGrade === g.id ? "bg-[#e4f2ee] text-teal-800 border border-teal-200" : "bg-white border border-slate-200 text-slate-700 hover:bg-[#e4f2ee]"}`}>
              {g.name}
            </button>
          ))}
        </div>
        </div>
        <div>
        <p className="mb-2 text-sm font-semibold text-slate-700">Section</p>
        <div className="flex flex-wrap gap-2">
        {sections.map((sec) => (
          <button key={sec.id} aria-pressed={selectedSection === sec.id} onClick={() => setPickedSection(sec.id)}
            className={`px-3 py-1.5 rounded-lg text-sm font-medium transition-colors ${selectedSection === sec.id ? "bg-[#e4f2ee] text-teal-800 border border-teal-200" : "bg-white border border-slate-200 text-slate-700 hover:bg-[#e4f2ee]"}`}>
            Section {sec.name}
          </button>
        ))}
        </div>
        </div>
      </section>

      {showForm && (
        <div className="card p-5 mb-6">
          <div className="flex items-center justify-between mb-4">
            <h3 className="font-semibold text-primary">Edit Student</h3>
            <button onClick={() => { setShowForm(false); setEditId(null); editIdRef.current = null; }} className="text-gray-400 hover:text-gray-600"><X size={18} /></button>
          </div>
          <form onSubmit={handleSubmit} className="grid grid-cols-2 md:grid-cols-3 gap-4">
            <div><label className="label">Full Name *</label><input className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required /></div>
            <div><label className="label">Name (Nepali)</label><input className="input" value={form.nameNp} onChange={(e) => setForm({ ...form, nameNp: e.target.value })} /></div>
            <div><label className="label">Roll No</label><input type="number" className="input" value={form.rollNo || ""} onChange={(e) => setForm({ ...form, rollNo: parseInt(e.target.value) || undefined })} /></div>
            <div><label className="label">Date of Birth (BS)</label><BSDatePicker value={form.dateOfBirth} onChange={(date) => setForm({ ...form, dateOfBirth: date })} placeholder="2068/03/15" /></div>
            <div>
              <label className="label">Gender</label>
              <select className="input" value={form.gender} onChange={(e) => setForm({ ...form, gender: e.target.value })}>
                <option value="">Select</option><option>Male</option><option>Female</option><option>Other</option>
              </select>
            </div>
            <div><label className="label">Father&apos;s Name</label><input className="input" value={form.fatherName} onChange={(e) => setForm({ ...form, fatherName: e.target.value })} /></div>
            <div><label className="label">Mother&apos;s Name</label><input className="input" value={form.motherName} onChange={(e) => setForm({ ...form, motherName: e.target.value })} /></div>
            <div><label className="label">Guardian Phone</label><input className="input" value={form.guardianPhone} onChange={(e) => setForm({ ...form, guardianPhone: e.target.value })} /></div>
            <div><label className="label">Address</label><input className="input" value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} /></div>
            <StudentPhotoPicker key={editId} photo={form.photo} processing={readingPhoto}
              disabled={saving} onProcessing={setReadingPhoto} onChange={photo => {
                setPhotoChanged(true);
                setForm(current => ({ ...current, photo }));
              }} />
            <div className="col-span-full flex justify-end"><button type="submit" disabled={saving || readingPhoto} className="btn-primary"><Save size={16} /> {saving ? "Saving..." : "Update"}</button></div>
          </form>
        </div>
      )}

      {/* Search + deactivated toggle */}
      <div className="flex flex-col sm:flex-row sm:items-center gap-3 mb-4">
        <div className="relative flex-1">
          <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
          <input className="input pl-9" type="search" aria-label="Search students by name or roll number" placeholder="Search name or roll number" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <label className="flex items-center gap-2 text-sm text-gray-600 cursor-pointer shrink-0">
          <input type="checkbox" checked={showDeactivated} onChange={(e) => setShowDeactivated(e.target.checked)} className="rounded" />
          Show deactivated
        </label>
      </div>
      {showDeactivated && (
        <p className="text-xs text-amber-700 bg-amber-50 rounded-lg px-3 py-2 mb-4">
          Deactivated students in this section. Reactivate to return a student to the active roster.
        </p>
      )}

      {/* Mobile: one card per student (the table needs ~640px). */}
      <div className="md:hidden space-y-2">
        {gradesError || studentsError || loadingGrades || loadingStudents || filtered.length === 0 ? (
          <div className="card">{state}</div>
        ) : filtered.map((s) => (
          <div
            key={s.id}
            onClick={() => router.push(`/admin/students/${s.id}`)}
            className="card p-3 flex items-center gap-3 cursor-pointer active:bg-surface"
          >
            <div className="w-10 h-10 rounded-full bg-primary/10 flex items-center justify-center shrink-0">
              <span className="text-sm font-bold text-primary">{s.rollNo || s.name[0]}</span>
            </div>
            <div className="min-w-0 flex-1">
              <div className="font-medium text-primary truncate">{s.name}</div>
              {s.nameNp && <div className="text-xs text-gray-400 truncate">{s.nameNp}</div>}
              <div className="text-xs text-gray-500 mt-0.5">
                {[s.gender, s.dateOfBirth, s.guardianPhone].filter(Boolean).join(" · ") || "—"}
              </div>
            </div>
            <div className="flex items-center shrink-0">{rowActions(s, 16, "p-2.5")}</div>
          </div>
        ))}
      </div>

      <div className="card overflow-hidden hidden md:block">
        <div className="overflow-x-auto"><table className="w-full text-sm">
          <thead>
            <tr className="table-header">
              <th className="text-left px-5 py-3">Roll</th>
              <th className="text-left px-5 py-3">Name</th>
              <th className="text-left px-5 py-3">DOB</th>
              <th className="text-left px-5 py-3">Gender</th>
              <th className="text-left px-5 py-3">Guardian</th>
              <th className="text-right px-5 py-3">Actions</th>
            </tr>
          </thead>
          <tbody>
            {gradesError || studentsError || loadingGrades || loadingStudents || filtered.length === 0 ? (
              <tr><td colSpan={6}>{state}</td></tr>
            ) : filtered.map((s) => (
              <tr
                key={s.id}
                onClick={() => router.push(`/admin/students/${s.id}`)}
                className="border-t border-gray-100 hover:bg-surface transition-colors cursor-pointer"
              >
                <td className="px-5 py-3 text-gray-400 font-medium">{s.rollNo || "—"}</td>
                <td className="px-5 py-3">
                  <div className="flex items-center gap-2">
                    <div className="w-7 h-7 rounded-full bg-primary/10 flex items-center justify-center shrink-0">
                      <span className="text-[10px] font-bold text-primary">{s.name[0]}</span>
                    </div>
                    <div>
                      <div className="font-medium text-primary">{s.name}</div>
                      {s.nameNp && <div className="text-xs text-gray-400">{s.nameNp}</div>}
                    </div>
                  </div>
                </td>
                <td className="px-5 py-3 text-gray-500">{s.dateOfBirth || "—"}</td>
                <td className="px-5 py-3 text-gray-500">{s.gender || "—"}</td>
                <td className="px-5 py-3 text-gray-500 text-xs">{s.guardianPhone || "—"}</td>
                <td className="px-5 py-3 text-right">
                  <div className="flex items-center justify-end gap-1">{rowActions(s, 14, "p-1.5")}</div>
                </td>
              </tr>
            ))}
          </tbody>
        </table></div>
      </div>
    </div>
  );
}