"use client";
import FeeNoticeRegister from "./FeeNoticeRegister";
import { allocateCollection, formatFeeAmount, remainingFee, sumFeeAmounts } from "@/lib/feeAmounts";
import type { PrintableNotice, PrintableReceipt } from "@/lib/feePrintUtils";
import { useState, useRef } from "react";
import useSWR, { useSWRConfig } from "swr";
import { api } from "@/lib/api";
import { useAuth } from "@/hooks/useAuth";
import { useGrades, useExamTypes } from "@/hooks/useReferenceData";
import toast from "react-hot-toast";
import { Plus, Save, Trash2, Printer, X, Receipt, Edit2, ArrowLeft, ChevronRight, FileText, Check } from "lucide-react";
import { getCurrentBSMonthName, getTodayBS } from "@/lib/bsDate";
import BSDatePicker from "@/components/ui/BSDatePicker";
import { useConfirm } from "@/components/ui/ConfirmDialog";

interface FeeCategory { id: string; name: string; description?: string }
interface Grade { id: string; name: string; sections?: { id: string; name: string }[] }
interface ExamType { id: string; name: string }
interface FeeStructure { id: string; feeCategoryId: string; amount: number; frequency: string; examTypeId?: string; feeCategory: { name: string }; examType?: { name: string } }
interface StudentOverview { beforeFeeStart?: boolean; id: string; name: string; rollNo?: number; totalDueUpToNow: number; totalPaid: number; paidAgainstDue?: number; balance: number; paidUpTo: string; pendingMonths: number }
interface FeeLedgerLine { categoryId: string; categoryName: string; amount: number; originalAmount?: number; paid: number }
interface MonthEntry {
  month: string; monthIndex: number; totalDue: number; totalPaid: number; status: string;
  categories: FeeLedgerLine[];
}
interface LedgerData {
  feeStartMonth: string;
  student: { id: string; name: string; rollNo?: number; className: string; section: string };
  monthGrid: MonthEntry[]; fixedFees: (FeeLedgerLine & { dueMonth?: string })[]; recentPayments: { paymentDate: string; category: string; paidMonth?: string; amount: number; receiptNumber?: string; noticeReference?: string; externalReceipt?: string }[];
  scholarshipCategories?: FeeCategory[];
  unappliedScholarships?: FeeCategory[];
}

const studentLedgerPath = (studentId: string, yearId: string) =>
  `/fees/student-ledger/${encodeURIComponent(studentId)}?academicYearId=${encodeURIComponent(yearId)}`;

function ScholarshipReduction({ fee }: { fee: FeeLedgerLine }) {
  if (fee.originalAmount === undefined || fee.originalAmount <= fee.amount) return null;
  return <span className="block text-xs font-medium text-emerald-700">
    Scholarship −Rs {formatFeeAmount(remainingFee(fee.originalAmount, fee.amount))} from Rs {formatFeeAmount(fee.originalAmount)}
  </span>;
}

const frequencies = [
  { value: "MONTHLY", label: "Monthly (×12)" }, { value: "ANNUAL", label: "Annual (×1)" },
  { value: "ONE_TIME", label: "One-Time" }, { value: "PER_EXAM", label: "Per Exam" },
];
const nepaliMonths = ["Baisakh","Jestha","Ashadh","Shrawan","Bhadra","Ashwin","Kartik","Mangsir","Poush","Magh","Falgun","Chaitra"];

type Tab = "notices" | "categories" | "structure" | "individual" | "collection" | "discounts";

export function FeeManagement({ initialStudentId = null }: { initialStudentId?: string | null }) {
  const { user } = useAuth();
  const readOnly = user?.role !== "ACCOUNTANT";
  const [tab, setTab] = useState<Tab>(() => user?.role === "ACCOUNTANT" || initialStudentId ? "collection" : "categories");
  const { activeYear, grades, loading: loadingGrades } = useGrades();
  const { examTypes, loading: loadingExamTypes } = useExamTypes();
  const { data: categoriesData, isLoading: loadingCategories, mutate: reloadCategories } =
    useSWR<FeeCategory[]>("/fees/categories");
  const categories = categoriesData ?? [];
  const loading = loadingGrades || loadingExamTypes || loadingCategories;

  if (loading) return <div className="card p-8 text-center text-gray-400">Loading...</div>;

  return (
    <div>
      <div className="mb-6">
        <h1 className="text-2xl font-display font-bold text-primary">Fee Management</h1>
        <p className="text-sm text-gray-500 mt-1">Categories, structure, individual fees, scholarships, and collection</p>
      </div>
      <div className="flex gap-1 mb-6 border-b overflow-x-auto">
        {([{ key: "categories", label: "Fee Categories" }, { key: "structure", label: "Fee Structure" }, { key: "individual", label: "Individual Fees" }, { key: "discounts", label: "Scholarships" }, { key: "collection", label: "Fee Collection" }, { key: "notices", label: "Fee Notices" }] as { key: Tab; label: string }[]).map((t) => (
          <button key={t.key} onClick={() => setTab(t.key)} className={`px-4 py-2 text-sm font-medium border-b-2 transition-all whitespace-nowrap shrink-0 ${tab === t.key ? "border-primary text-primary" : "border-transparent text-gray-500 hover:text-primary"}`}>{t.label}</button>
        ))}
      </div>
      {tab === "categories" && <CategoriesTab categories={categories} reloadCategories={reloadCategories} readOnly={readOnly} />}
      {tab === "structure" && activeYear && <StructureTab key={activeYear.id} activeYear={activeYear} categories={categories} grades={grades} examTypes={examTypes} readOnly={readOnly} />}
      {tab === "individual" && activeYear && <IndividualFeesTab activeYear={activeYear} categories={categories} grades={grades} readOnly={readOnly} />}
      {tab === "discounts" && activeYear && <DiscountsTab activeYear={activeYear} grades={grades} readOnly={readOnly} />}
      {tab === "notices" && activeYear && <FeeNoticeRegister key={activeYear.id} year={activeYear.id} grades={grades} readOnly={readOnly} />}
      {tab === "collection" && activeYear && <CollectionTab key={activeYear.id} activeYear={activeYear} grades={grades} initialStudentId={initialStudentId} readOnly={readOnly} />}
    </div>
  );
}

// ─── CATEGORIES TAB ─────────────────────────────────────

function CategoriesTab({ categories, reloadCategories, readOnly }: { categories: FeeCategory[]; reloadCategories: () => Promise<unknown>; readOnly?: boolean }) {
  const showConfirm = useConfirm();
  const [showForm, setShowForm] = useState(false);
  const [name, setName] = useState(""); const [description, setDescription] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState(""); const [editDesc, setEditDesc] = useState("");

  const handleAdd = async () => { if (!name.trim()) return; try { await api.post("/fees/categories", { name: name.trim(), description: description.trim() || undefined }); toast.success("Added"); setName(""); setDescription(""); setShowForm(false); await reloadCategories(); } catch (e: unknown) { toast.error(e instanceof Error ? e.message : "Unable to save changes."); } };
  const handleStartEdit = (cat: FeeCategory) => { setEditingId(cat.id); setEditName(cat.name); setEditDesc(cat.description || ""); };
  const handleSaveEdit = async () => { if (!editingId || !editName.trim()) return; try { await api.put(`/fees/categories/${editingId}`, { name: editName.trim(), description: editDesc.trim() || undefined }); toast.success("Updated"); setEditingId(null); await reloadCategories(); } catch (e: unknown) { toast.error(e instanceof Error ? e.message : "Unable to save changes."); } };
  const handleDelete = async (id: string) => { if (!await showConfirm({ title: "Remove category", message: "This fee category will be removed.", confirmLabel: "Remove", variant: "danger" })) return; try { await api.delete(`/fees/categories/${id}`); toast.success("Removed"); await reloadCategories(); } catch (e: unknown) { toast.error(e instanceof Error ? e.message : "Unable to save changes."); } };

  return (
    <div>
      <div className="flex items-center justify-between mb-4">
        <h2 className="font-semibold text-primary">{categories.length} Categories</h2>
        {!readOnly && <button onClick={() => setShowForm(!showForm)} className="btn-primary text-xs"><Plus size={14} /> Add</button>}
      </div>
      {!readOnly && showForm && (<div className="card p-4 mb-4"><div className="flex gap-3 items-end"><div className="flex-1"><label className="label">Name *</label><input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g., Tuition Fee" /></div><div className="flex-1"><label className="label">Description</label><input className="input" value={description} onChange={(e) => setDescription(e.target.value)} /></div><button onClick={handleAdd} className="btn-primary text-xs">Add</button><button onClick={() => setShowForm(false)} className="btn-ghost text-xs"><X size={14} /></button></div></div>)}
      <div className="card overflow-hidden">
        <div className="overflow-x-auto"><table className="w-full text-sm">
          <thead><tr className="table-header"><th className="text-left px-5 py-3">#</th><th className="text-left px-5 py-3">Name</th><th className="text-left px-5 py-3">Description</th>{!readOnly && <th className="text-right px-5 py-3">Actions</th>}</tr></thead>
          <tbody>{categories.map((cat, i) => (
            <tr key={cat.id} className="border-t border-gray-100 hover:bg-surface">
              <td className="px-5 py-3 text-gray-400">{i + 1}</td>
              <td className="px-5 py-3">{editingId === cat.id ? <input className="text-sm px-2 py-1 border border-primary rounded w-full" value={editName} onChange={(e) => setEditName(e.target.value)} autoFocus /> : <span className="font-medium text-primary">{cat.name}</span>}</td>
              <td className="px-5 py-3">{editingId === cat.id ? <input className="text-sm px-2 py-1 border border-gray-200 rounded w-full" value={editDesc} onChange={(e) => setEditDesc(e.target.value)} /> : <span className="text-gray-500">{cat.description || "—"}</span>}</td>
              {!readOnly && <td className="px-5 py-3 text-right">{editingId === cat.id ? (<><button onClick={handleSaveEdit} className="text-xs text-primary hover:underline">Save</button><button onClick={() => setEditingId(null)} className="text-xs text-gray-400 hover:underline ml-2">Cancel</button></>) : (<><button onClick={() => handleStartEdit(cat)} className="p-1.5 hover:bg-surface rounded text-gray-400 hover:text-primary"><Edit2 size={14} /></button><button onClick={() => handleDelete(cat.id)} className="p-1.5 hover:bg-red-50 rounded text-gray-400 hover:text-red-600"><Trash2 size={14} /></button></>)}</td>}
            </tr>))}</tbody>
        </table></div>
        {categories.length === 0 && <div className="p-8 text-center text-gray-400 text-sm">No categories.</div>}
      </div>
    </div>
  );
}

function EffectiveMonthSelect({ value, onChange, disabled }: {
  value: string; onChange: (month: string) => void; disabled?: boolean;
}) {
  return (
    <div className="mb-4">
      <label className="label">
        Effective from
        <select className="input mt-1 max-w-xs" value={value} onChange={event => onChange(event.target.value)} disabled={disabled}>
          {nepaliMonths.map(month => <option key={month}>{month}</option>)}
        </select>
      </label>
      <p className="mt-1 text-xs text-slate-600">Changes apply from this month until the next scheduled change. Earlier months keep their existing fees.</p>
      {nepaliMonths.indexOf(value) < nepaliMonths.indexOf(getCurrentBSMonthName()) &&
        <p className="mt-1 text-xs text-amber-800">You selected a past month. Saving can change balances from that month onward.</p>}
    </div>
  );
}

// ─── STRUCTURE TAB ──────────────────────────────────────

function StructureTab({ activeYear, categories, grades, examTypes, readOnly }: { activeYear: { id: string }; categories: FeeCategory[]; grades: Grade[]; examTypes: ExamType[]; readOnly?: boolean }) {
  const showConfirm = useConfirm();
  const [effectiveMonth, setEffectiveMonth] = useState(getCurrentBSMonthName);
  const [selectedGrade, setSelectedGrade] = useState("");
  type Entry = Pick<FeeStructure, "feeCategoryId" | "amount" | "frequency" | "examTypeId">;
  const [draft, setDraft] = useState<{ key: string | null; rows: Entry[] }>();
  const [saving, setSaving] = useState(false);

  // Save writes `entries` against the *currently* selected grade, and Copy to All
  // writes them to every grade in the year — a superseded response here misprices
  // a whole school. Keyed by grade, a response can only populate its own grade.
  const structureKey = selectedGrade
    ? `/fees/structure?academicYearId=${activeYear.id}&gradeId=${selectedGrade}&effectiveMonth=${effectiveMonth}`
    : null;
  const { data: structure, isLoading: loadingEntries, mutate: reloadStructure } = useSWR<FeeStructure[]>(structureKey);

  // Keep edits scoped to their source grade and month while SWR refreshes.
  const initialEntries: Entry[] = structure?.length
    ? structure.map(({ feeCategoryId, amount, frequency, examTypeId }) => ({ feeCategoryId, amount, frequency, examTypeId: examTypeId || undefined }))
    : categories.map(c => ({ feeCategoryId: c.id, amount: 0, frequency: "MONTHLY" }));
  const entries = draft?.key === structureKey ? draft.rows : initialEntries;
  function setEntries(update: (rows: Entry[]) => Entry[]) {
    setDraft(previous => ({ key: structureKey, rows: update(previous?.key === structureKey ? previous.rows : initialEntries) }));
  }
  const handleEntryChange = (i: number, f: string, v: string | number) => { setEntries((p) => { const u = [...p]; u[i] = { ...u[i], [f]: v }; if (f === "frequency" && v !== "PER_EXAM") u[i].examTypeId = undefined; return u; }); };
  const handleAddRow = () => { setEntries((p) => [...p, { feeCategoryId: "", amount: 0, frequency: "PER_EXAM", examTypeId: "" }]); };
  const handleRemoveRow = (i: number) => { setEntries((p) => p.filter((_, idx) => idx !== i)); };
  const validEntries = entries.filter(entry => entry.feeCategoryId && entry.amount > 0);
  const handleSave = async () => {
    if (!selectedGrade || loadingEntries || !structure || saving) return;
    if (validEntries.length === 0 && structure.length > 0) {
      const confirmed = await showConfirm({
        title: "Clear this grade’s fee structure?",
        message: `Remove this grade’s fees from ${effectiveMonth}. Later scheduled changes still apply.`,
        confirmLabel: "Clear fee structure",
        variant: "warning",
      });
      if (!confirmed) return;
    }
    setSaving(true);
    try {
      await api.post("/fees/structure/bulk", { academicYearId: activeYear.id, gradeId: selectedGrade, entries: validEntries, effectiveMonth });
      await reloadStructure();
      toast.success(validEntries.length > 0 ? "Saved" : "Cleared");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not save fee structure");
    } finally {
      setSaving(false);
    }
  };
  const handleCopyToAll = async () => {
    if (!selectedGrade || loadingEntries || !structure || saving || validEntries.length === 0) return;
    if (!await showConfirm({ title: "Copy to all grades", message: `Copy this fee structure to all other grades from ${effectiveMonth}.`, confirmLabel: "Copy", variant: "warning" })) return;
    setSaving(true);
    try {
      for (const grade of grades) {
        if (grade.id !== selectedGrade) {
          await api.post("/fees/structure/bulk", { academicYearId: activeYear.id, gradeId: grade.id, entries: validEntries, effectiveMonth });
        }
      }
      toast.success(`Copied to ${grades.length - 1} grades`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not copy fee structure");
    } finally {
      setSaving(false);
    }
  };
  const calcAnnual = (e: { amount: number; frequency: string }) => e.frequency === "MONTHLY" ? e.amount * 12 : e.amount;

  return (
    <div>
      <EffectiveMonthSelect value={effectiveMonth} onChange={month => { setDraft(undefined); setEffectiveMonth(month); }} disabled={saving} />
      <div className="mb-4"><label className="label">Grade</label><select className="input max-w-xs" value={selectedGrade} onChange={e => { setDraft(undefined); setSelectedGrade(e.target.value); }}><option value="">Select</option>{grades.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</select></div>
      {selectedGrade && structure && entries.length > 0 && (
        <div className="card overflow-hidden mb-4">
          <div className="overflow-x-auto"><table className="w-full text-sm">
            <thead><tr className="table-header"><th className="text-left px-4 py-2">Category</th><th className="w-28 px-4 py-2">Amount</th><th className="w-36 px-4 py-2">Frequency</th><th className="w-36 px-4 py-2">Exam</th><th className="w-28 text-right px-4 py-2">Annualized</th><th className="w-12"></th></tr></thead>
            <tbody>{entries.map((entry, i) => (
              <tr key={i} className="border-t border-gray-100">
                <td className="px-4 py-2"><select disabled={readOnly} value={entry.feeCategoryId} onChange={(e) => handleEntryChange(i, "feeCategoryId", e.target.value)} className="w-full text-xs px-2 py-1.5 border border-gray-200 rounded"><option value="">Select</option>{categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></td>
                <td className="px-4 py-2"><input disabled={readOnly} type="number" min={0} step="0.01" value={entry.amount || ""} onChange={(e) => handleEntryChange(i, "amount", parseFloat(e.target.value) || 0)} className="w-full text-xs px-2 py-1.5 border border-gray-200 rounded" /></td>
                <td className="px-4 py-2"><select disabled={readOnly} value={entry.frequency} onChange={(e) => handleEntryChange(i, "frequency", e.target.value)} className="w-full text-xs px-2 py-1.5 border border-gray-200 rounded">{frequencies.map((f) => <option key={f.value} value={f.value}>{f.label}</option>)}</select></td>
                <td className="px-4 py-2">{entry.frequency === "PER_EXAM" ? <select disabled={readOnly} value={entry.examTypeId || ""} onChange={(e) => handleEntryChange(i, "examTypeId", e.target.value)} className="w-full text-xs px-2 py-1.5 border border-gray-200 rounded"><option value="">Select</option>{examTypes.map((et) => <option key={et.id} value={et.id}>{et.name}</option>)}</select> : <span className="text-xs text-gray-400">—</span>}</td>
                <td className="px-4 py-2 text-right font-semibold text-primary">Rs {formatFeeAmount(calcAnnual(entry))}</td>
                <td className="px-4 py-2">{!readOnly && <button onClick={() => handleRemoveRow(i)} className="p-1 hover:bg-red-50 rounded text-gray-300 hover:text-red-600"><Trash2 size={12} /></button>}</td>
              </tr>))}</tbody>
            <tfoot><tr className="border-t-2 border-primary"><td colSpan={4} className="px-4 py-2 text-right font-bold text-primary">Total Annualized</td><td className="px-4 py-2 text-right font-bold text-primary">Rs {formatFeeAmount(sumFeeAmounts(entries, calcAnnual))}</td><td></td></tr></tfoot>
          </table></div>
        </div>
      )}
      {selectedGrade && entries.length === 0 && <div className="card p-6 mb-4 text-center text-gray-400 text-sm">No entries. Add below.</div>}
      {selectedGrade && !readOnly && (<div className="flex gap-2"><button onClick={handleAddRow} className="btn-ghost text-xs"><Plus size={14} /> Add Per-Exam Row</button><button onClick={handleSave} disabled={saving || !structure} className="btn-primary text-sm"><Save size={16} /> {saving ? "Saving..." : "Save"}</button><button onClick={handleCopyToAll} disabled={saving || !structure || validEntries.length === 0} className="btn-outline text-xs">Copy to All</button></div>)}
      {!selectedGrade && <div className="card p-8 text-center text-gray-400">Select a grade.</div>}
    </div>
  );
}

// ─── INDIVIDUAL FEES TAB (Hostel, Food, etc.) ──────────

const emptyIndividualFee = { feeCategoryId: "", amount: "", frequency: "MONTHLY" };

function IndividualFeesTab({ activeYear, categories, grades, readOnly }: { activeYear: { id: string }; categories: FeeCategory[]; grades: Grade[]; readOnly?: boolean }) {
  const [effectiveMonth, setEffectiveMonth] = useState(getCurrentBSMonthName);
  const [selectedGrade, setSelectedGrade] = useState("");
  const [selectedSection, setSelectedSection] = useState("");
  const [selectedStudent, setSelectedStudent] = useState("");
  const [form, setForm] = useState(emptyIndividualFee);
  const [saving, setSaving] = useState(false);

  // The grade list already carries its sections, so picking a grade needs no
  // fetch at all — this used to refetch every grade in the year to read one.
  const sections = grades.find((g) => g.id === selectedGrade)?.sections ?? [];
  const { data: gradeStructures } = useSWR<FeeStructure[]>(
    selectedGrade ? `/fees/structure?gradeId=${selectedGrade}&academicYearId=${activeYear.id}&effectiveMonth=${effectiveMonth}` : null
  );
  const gradeCategoryIds = (gradeStructures ?? []).map((s) => s.feeCategoryId);
  const { data: studentsData } = useSWR<{ id: string; name: string }[]>(
    selectedSection ? `/students?sectionId=${selectedSection}` : null
  );
  const students = studentsData ?? [];
  const { data: assignmentsData, mutate: reloadAssignments } = useSWR<FeeStructure[]>(
    selectedStudent ? `/fees/assignments?studentId=${selectedStudent}&academicYearId=${activeYear.id}&effectiveMonth=${effectiveMonth}` : null
  );
  const assignments = assignmentsData ?? [];

  function handleStudentChange(id: string) {
    setSelectedStudent(id);
    setForm(emptyIndividualFee);
  }

  function handleGradeChange(id: string) {
    setSelectedGrade(id);
    setSelectedSection("");
    handleStudentChange("");
  }

  function handleSectionChange(id: string) {
    setSelectedSection(id);
    handleStudentChange("");
  }

  async function saveIndividualFee(action: () => Promise<unknown>, message: string) {
    if (saving) return;
    setSaving(true);
    try {
      await action();
      await reloadAssignments();
      setForm(emptyIndividualFee);
      toast.success(message);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not update individual fee");
    } finally {
      setSaving(false);
    }
  }

  function handleAssign() {
    if (!selectedStudent || !form.feeCategoryId || !form.amount) return;
    void saveIndividualFee(() => api.post("/fees/assignments", {
      studentId: selectedStudent, academicYearId: activeYear.id, feeCategoryId: form.feeCategoryId,
      amount: Number(form.amount), frequency: form.frequency, effectiveMonth,
    }), "Individual fee saved");
  }

  function handleRemove(id: string) {
    void saveIndividualFee(() => api.delete(`/fees/assignments/${id}`, { effectiveMonth }), "Individual fee removed");
  }

  const availableCategories = categories.filter(c => !gradeCategoryIds.includes(c.id));

  return (
    <div>
      <EffectiveMonthSelect value={effectiveMonth} onChange={month => { setEffectiveMonth(month); setForm(emptyIndividualFee); }} disabled={saving} />
      <p className="text-sm text-gray-500 mb-4">Assign fees that apply to specific students only — like hostel, food, or transport. These appear automatically in the student&apos;s collection ledger.</p>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-4">
        <div><label className="label">Grade</label><select className="input" disabled={saving} value={selectedGrade} onChange={(e) => handleGradeChange(e.target.value)}><option value="">Select</option>{grades.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</select></div>
        <div><label className="label">Section</label><select className="input" disabled={saving} value={selectedSection} onChange={(e) => handleSectionChange(e.target.value)}><option value="">Select</option>{sections.map((s) => <option key={s.id} value={s.id}>Section {s.name}</option>)}</select></div>
        <div><label className="label">Student</label><select className="input" disabled={saving} value={selectedStudent} onChange={(e) => handleStudentChange(e.target.value)}><option value="">Select</option>{students.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></div>
      </div>
      {selectedStudent && (<>
        {!readOnly && (<div className="card p-4 mb-4"><h3 className="text-sm font-semibold text-primary mb-3">Individual Fee</h3>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 items-end">
            <div><label className="label">Category</label><select className="input" disabled={saving} value={form.feeCategoryId} onChange={event => {
              const feeCategoryId = event.target.value;
              const existing = assignments.find(fee => fee.feeCategoryId === feeCategoryId);
              setForm({ feeCategoryId, amount: existing ? String(existing.amount) : "", frequency: existing?.frequency ?? "MONTHLY" });
            }}><option value="">Select</option>{availableCategories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></div>
            <div><label className="label">Amount (Rs)</label><input className="input" disabled={saving} type="number" min={0} step="0.01" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} placeholder="2000" /></div>
            <div><label className="label">Frequency</label><select className="input" disabled={saving} value={form.frequency} onChange={(e) => setForm({ ...form, frequency: e.target.value })}><option value="MONTHLY">Monthly</option><option value="ANNUAL">Annual</option><option value="ONE_TIME">One-Time</option></select></div>
            <button onClick={handleAssign} disabled={saving || !assignmentsData || !form.feeCategoryId || !form.amount} className="btn-primary text-xs">Save Fee</button>
          </div>
        </div>)}
        {assignments.length > 0 && (<div className="card overflow-hidden"><div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr className="table-header"><th className="text-left px-4 py-2">Category</th><th className="text-center px-4 py-2">Amount</th><th className="text-center px-4 py-2">Frequency</th>{!readOnly && <th className="w-12"></th>}</tr></thead><tbody>{assignments.map((a) => (<tr key={a.id} className="border-t border-gray-100"><td className="px-4 py-2 font-medium text-primary">{a.feeCategory.name}</td><td className="px-4 py-2 text-center font-semibold">Rs {formatFeeAmount(a.amount)}</td><td className="px-4 py-2 text-center"><span className="text-xs px-2 py-0.5 rounded-full bg-purple-50 text-purple-700">{a.frequency}</span></td>{!readOnly && <td className="px-4 py-2"><button onClick={() => handleRemove(a.id)} disabled={saving} aria-label={`Remove ${a.feeCategory.name}`} className="p-1.5 hover:bg-red-50 rounded text-gray-400 hover:text-red-600"><Trash2 size={14} /></button></td>}</tr>))}</tbody></table></div></div>)}
        {assignments.length === 0 && <div className="card p-6 text-center text-gray-400 text-sm">No individual fees assigned.</div>}
      </>)}
      {!selectedStudent && <div className="card p-8 text-center text-gray-400">Select grade, section, and student to assign individual fees.</div>}
    </div>
  );
}

// ─── DISCOUNTS TAB ──────────────────────────────────────

interface Scholarship {
  id: string;
  feeCategory: FeeCategory;
  discountType: "PERCENTAGE" | "FLAT";
  overrideAmount: number;
  discountPercent: number | null;
  reason: string | null;
}

const blankScholarship = { feeCategoryId: "", discountType: "PERCENTAGE", amount: "", reason: "" };

function DiscountsTab({ activeYear, grades, readOnly }: { activeYear: { id: string }; grades: Grade[]; readOnly?: boolean }) {
  const [effectiveMonth, setEffectiveMonth] = useState(getCurrentBSMonthName);
  const [selectedGrade, setSelectedGrade] = useState("");
  const [selectedSection, setSelectedSection] = useState("");
  const [selectedStudent, setSelectedStudent] = useState("");
  const [form, setForm] = useState(blankScholarship);
  const [saving, setSaving] = useState(false);
  const { mutate } = useSWRConfig();
  const sections = grades.find((grade) => grade.id === selectedGrade)?.sections ?? [];
  const { data: students = [] } = useSWR<{ id: string; name: string }[]>(
    selectedSection ? `/students?sectionId=${selectedSection}` : null
  );

  const ledgerKey = selectedStudent ? `${studentLedgerPath(selectedStudent, activeYear.id)}&effectiveMonth=${effectiveMonth}` : null;
  const ledger = useSWR<LedgerData>(ledgerKey);
  const overrides = useSWR<Scholarship[]>(
    selectedStudent ? `/fees/overrides?studentId=${selectedStudent}&academicYearId=${activeYear.id}&effectiveMonth=${effectiveMonth}` : null
  );
  const categories = ledger.data?.scholarshipCategories ?? [];
  const unapplied = new Set(ledger.data?.unappliedScholarships?.map(({ id }) => id));
  const percent = form.discountType === "PERCENTAGE";

  function resetStudent(id = "") {
    setSelectedStudent(id);
    setForm(blankScholarship);
  }

  async function refreshScholarships() {
    await Promise.all([
      overrides.mutate(),
      ledger.mutate(),
      mutate(key => {
        if (typeof key !== "string") return false;
        const [route, query] = key.split("?");
        const affected = ["/fees/section-overview", "/accountant-reports/defaulters", "/accountant-reports/monthly-summary"];
        const params = new URLSearchParams(query);
        return affected.includes(route) && params.get("academicYearId") === activeYear.id;
      }, undefined, { revalidate: true }),
    ]);
  }

  async function save(action: () => Promise<unknown>, success: string) {
    if (saving) return;
    setSaving(true);
    try {
      await action();
      await refreshScholarships();
      toast.success(success);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not update scholarship");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div>
      <EffectiveMonthSelect value={effectiveMonth} onChange={month => { setEffectiveMonth(month); setForm(blankScholarship); }} disabled={saving} />
      <div className="mb-4 grid gap-4 sm:grid-cols-3">
        <label className="label">Grade<select className="input" disabled={saving} value={selectedGrade} onChange={e => {
          setSelectedGrade(e.target.value); setSelectedSection(""); resetStudent();
        }}><option value="">Select</option>{grades.map(grade => <option key={grade.id} value={grade.id}>{grade.name}</option>)}</select></label>
        <label className="label">Section<select className="input" disabled={saving} value={selectedSection} onChange={e => {
          setSelectedSection(e.target.value); resetStudent();
        }}><option value="">Select</option>{sections.map(section => <option key={section.id} value={section.id}>Section {section.name}</option>)}</select></label>
        <label className="label">Student<select className="input" disabled={saving} value={selectedStudent} onChange={e => resetStudent(e.target.value)}>
          <option value="">Select</option>{students.map(student => <option key={student.id} value={student.id}>{student.name}</option>)}
        </select></label>
      </div>

      {!selectedStudent ? <div className="card p-8 text-center text-slate-600">Select a grade, section, and student.</div> : (
        <>
          {ledger.error && <p role="alert" className="mb-3 text-sm text-red-700">Could not load the student’s billable fees. <button type="button" className="underline" onClick={() => void ledger.mutate()}>Retry</button></p>}
          {!readOnly && (
            <form className="card mb-4 p-4" onSubmit={event => {
              event.preventDefault();
              if (!categories.some(category => category.id === form.feeCategoryId) || form.amount.trim() === "") return;
              const value = Number(form.amount);
              void save(async () => {
                await api.post("/fees/overrides", {
                  studentId: selectedStudent, feeCategoryId: form.feeCategoryId, academicYearId: activeYear.id,
                  effectiveMonth, discountType: form.discountType, reason: form.reason.trim() || undefined,
                  ...(percent ? { discountPercent: value } : { overrideAmount: value }),
                });
                setForm(blankScholarship);
              }, "Scholarship applied.");
            }}>
              <h3 className="mb-3 text-sm font-semibold text-primary">Apply Scholarship</h3>
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                <label className="label">Fee to discount<select className="input mt-1" value={form.feeCategoryId} required onChange={e => setForm({ ...form, feeCategoryId: e.target.value })}>
                  <option value="">Choose a billed fee</option>
                  {categories.map(category => <option key={category.id} value={category.id}>{category.name}</option>)}
                </select></label>
                <label className="label">Type<select className="input mt-1" value={form.discountType} onChange={e => setForm({ ...form, discountType: e.target.value, amount: "" })}>
                  <option value="PERCENTAGE">Percentage discount</option>
                  <option value="FLAT">Set a reduced fee</option>
                </select></label>
                <label className="label">{percent ? "Discount (%)" : "Fee after scholarship (Rs)"}
                  <input className="input mt-1" type="number" required step="0.01" min={percent ? 0.01 : 0} max={percent ? 100 : 500000}
                    value={form.amount} onChange={e => setForm({ ...form, amount: e.target.value })} />
                </label>
                <label className="label">Reason<input className="input mt-1" value={form.reason} maxLength={500} onChange={e => setForm({ ...form, reason: e.target.value })} /></label>
              </div>
              {ledger.isLoading && <p role="status" className="mt-2 text-xs text-slate-600">Loading billed fees…</p>}
              {ledger.data && !categories.length && <p className="mt-2 text-xs text-slate-600">This student has no fees to discount.</p>}
              <button className="btn-primary mt-3 text-xs" disabled={saving || Boolean(ledger.error) || !categories.some(category => category.id === form.feeCategoryId)}>
                {saving ? "Saving…" : "Apply Scholarship"}
              </button>
            </form>
          )}

          {overrides.error ? (
            <p role="alert" className="text-sm text-red-700">Could not load scholarships. <button type="button" className="underline" onClick={() => void overrides.mutate()}>Retry</button></p>
          ) : overrides.isLoading ? <p role="status" className="text-sm text-slate-600">Loading scholarships…</p>
            : !overrides.data?.length ? <div className="card p-6 text-center text-sm text-slate-600">No scholarships.</div>
            : (
              <div className="card overflow-x-auto">
                <table className="w-full text-sm">
                  <thead><tr className="table-header">
                    <th scope="col" className="px-4 py-2 text-left">Fee category</th>
                    <th scope="col" className="px-4 py-2 text-left">Scholarship</th>
                    <th scope="col" className="px-4 py-2 text-left">Reason</th>
                    {!readOnly && <th scope="col" className="px-4 py-2"><span className="sr-only">Action</span></th>}
                  </tr></thead>
                  <tbody>{overrides.data.map(entry => (
                    <tr key={entry.id} className="border-t border-slate-100">
                      <td className="px-4 py-2 font-medium text-primary">{entry.feeCategory.name}
                        {unapplied.has(entry.feeCategory.id) && <span className="block text-xs text-amber-800">Unapplied · this fee is not billed to the student</span>}
                      </td>
                      <td className="px-4 py-2">{entry.discountType === "PERCENTAGE" ? `${entry.discountPercent}% off` : `Fee set to Rs ${formatFeeAmount(entry.overrideAmount)}`}</td>
                      <td className="px-4 py-2 text-slate-600">{entry.reason || "—"}</td>
                      {!readOnly && <td className="px-4 py-2 text-right">
                        <button type="button" aria-label={`Remove scholarship for ${entry.feeCategory.name}`}
                          disabled={saving} className="rounded p-1.5 text-red-700 hover:bg-red-50"
                          onClick={() => void save(() => api.delete(`/fees/overrides/${entry.id}`, { effectiveMonth }), "Scholarship removed.")}>
                          <Trash2 size={14} />
                        </button>
                      </td>}
                    </tr>
                  ))}</tbody>
                </table>
              </div>
            )}
        </>
      )}
    </div>
  );
}

// ─── COLLECTION TAB (Redesigned) ────────────────────────

function CollectionTab({ activeYear, grades, initialStudentId, readOnly }: { activeYear: { id: string }; grades: Grade[]; initialStudentId: string | null; readOnly: boolean }) {
  const [selectedGrade, setSelectedGrade] = useState("");
  const [selectedSection, setSelectedSection] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [noticeQuery, setNoticeQuery] = useState("");
  const [selectedNotice, setSelectedNotice] = useState("");
  const [externalReceipt, setExternalReceipt] = useState("");
  const [partial, setPartial] = useState("");
  const [currentMonth, setCurrentMonth] = useState(getCurrentBSMonthName);

  // Payment
  const [payMonths, setPayMonths] = useState<string[]>([]);
  const [payFixed, setPayFixed] = useState<{ categoryId: string; amount: number }[]>([]);
  const [paymentDate, setPaymentDate] = useState(getTodayBS);
  const [paymentMethod, setPaymentMethod] = useState("CASH");
  const [receivedFrom, setReceivedFrom] = useState("");
  const [saving, setSaving] = useState(false);
  const [receipt, setReceipt] = useState<{ receiptNumber: string; totalAmount: number; studentName: string; paymentDate: string } | null>(null);
  const paymentRequest = useRef<{ signature: string; key: string } | null>(null);
  const paymentPending = useRef(false);
  const { mutate } = useSWRConfig();
  const { data: printableReceipt, error: printError, mutate: retryReceipt } = useSWR<PrintableReceipt>(
    receipt ? `/fees/receipt/${encodeURIComponent(receipt.receiptNumber)}` : null,
  );
  const [openStudentId, setOpenStudentId] = useState(initialStudentId);

  const { data: notices, mutate: reloadNotices, error: noticeError } = useSWR<Array<{
    reference: string; month: string; remaining: number; status: string; snapshot: { grandTotal: number; noticeDate: string };
  }>>(openStudentId ? `/fees/notices?studentId=${openStudentId}&academicYearId=${activeYear.id}` : null);

  const [printing, setPrinting] = useState(false);
  async function printNotices(mode: "single" | "compact" | "individual") {
    if (printing || (mode === "single" ? !openStudentId : !selectedSection)) return;
    setPrinting(true);
    try {
      const print = await import("@/lib/feePrintUtils");
      const period = { academicYearId: activeYear.id, month: currentMonth };
      const query = new URLSearchParams(period);
      if (mode === "single") {
        const snapshot = readOnly
          ? await api.get<PrintableNotice>(`/fees/invoice/${openStudentId}?${query}`)
          : await api.post<PrintableNotice>("/fees/notices", { ...period, dueDate: dueDate || undefined, studentId: openStudentId });
        void reloadNotices();
        print.printInvoice(snapshot);
      } else {
        query.set("sectionId", selectedSection);
        const snapshots = readOnly
          ? await api.get<PrintableNotice[]>(`/fees/invoices-bulk?${query}`)
          : await api.post<PrintableNotice[]>("/fees/notices", { ...period, dueDate: dueDate || undefined, sectionId: selectedSection });
        if (!snapshots.length) return toast.error("No fee notices");
        print.printBulkInvoices(snapshots, mode);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to prepare notices.");
    } finally {
      setPrinting(false);
    }
  }

  async function findNotice() {
    try {
      const matches = await api.get<{ reference: string; month: string; studentId: string }[]>(
        `/fees/notices?academicYearId=${activeYear.id}&reference=${encodeURIComponent(noticeQuery.trim())}`
      );
      if (!matches.length) return toast.error("No matching fee notice this academic year.");
      const notice = matches[0];
      setSelectedGrade(""); setSelectedSection("");
      setCurrentMonth(notice.month);
      setSelectedNotice(notice.reference);
      openLedger(notice.studentId);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not load notice.");
    }
  }

  // Sections come from the grade list already in hand — no fetch needed.
  const sections = grades.find((g) => g.id === selectedGrade)?.sections ?? [];

  // Section and month are both part of the overview's identity, so they are one
  // key rather than two request streams that could supersede each other.
  const { data: overviewData, isLoading: loadingOverview, mutate: reloadOverview } = useSWR<{ students: StudentOverview[] }>(
    selectedSection
      ? `/fees/section-overview?sectionId=${selectedSection}&academicYearId=${activeYear.id}&currentMonth=${currentMonth}`
      : null
  );
  const overview: StudentOverview[] = overviewData?.students ?? [];

  // Collect posts `ledger.student.id` with amounts read off `ledger.monthGrid`, so
  // the ledger on screen must be the student whose row was clicked. Keying it by
  // student closes the window where a payment could be taken against the student
  // the operator had just navigated away from.
  const { data: ledger, error: ledgerError, isLoading: loadingLedger, mutate: reloadLedger } = useSWR<LedgerData>(
    openStudentId ? studentLedgerPath(openStudentId, activeYear.id) : null
  );

  // Reset only on navigation. A background refresh must preserve the payment draft.
  function openLedger(studentId: string) {
    setPayMonths([]); setPayFixed([]);
    setPartial(""); setExternalReceipt("");
    setPaymentDate(getTodayBS());
    setReceivedFrom("");
    setOpenStudentId(studentId);
  }

  const handleGradeChange = (id: string) => {
    setSelectedGrade(id); setSelectedSection(""); setOpenStudentId(null); setReceipt(null);
  };

  const handleSectionChange = (sectionId: string) => {
    setSelectedSection(sectionId); setOpenStudentId(null); setReceipt(null);
  };

  const handleMonthChange = (month: string) => setCurrentMonth(month);

  const handleOpenLedger = (studentId: string) => {
    setReceipt(null);
    setSelectedNotice("");
    openLedger(studentId);
  };

  const handleCloseLedger = () => { setSelectedNotice(""); setOpenStudentId(null); setReceipt(null); };

  const togglePayMonth = (month: string) => {
    setPartial("");
    setPayMonths((prev) => prev.includes(month) ? prev.filter((m) => m !== month) : [...prev, month]);
  };

  const togglePayFixed = (categoryId: string, amount: number) => {
    setPartial("");
    setPayFixed((prev) => prev.some((f) => f.categoryId === categoryId) ? prev.filter((f) => f.categoryId !== categoryId) : [...prev, { categoryId, amount }]);
  };

  const calendarMonthIndex = nepaliMonths.indexOf(getCurrentBSMonthName()) + 1;
  const selectedMonths = (ledger?.monthGrid ?? [])
    .filter(({ month }) => payMonths.includes(month))
    .map(({ month, monthIndex, categories }) => ({
      month,
      inAdvance: monthIndex > calendarMonthIndex,
      items: categories.filter(({ amount, paid }) => amount > paid)
        .map(({ categoryId, amount, paid }) => ({ feeCategoryId: categoryId, amount: remainingFee(amount, paid), paidMonth: month })),
    }))
    .filter(({ items }) => items.length > 0);
  const selectedFixed = payFixed.flatMap(({ categoryId }) => (ledger?.fixedFees ?? [])
    .filter(fee => fee.categoryId === categoryId && fee.amount > fee.paid)
    .map(fee => ({ label: fee.categoryName, feeCategoryId: categoryId, amount: remainingFee(fee.amount, fee.paid) })));
  const selectedItems = [
    ...selectedMonths.flatMap((month) => month.items),
    ...selectedFixed.map(({ feeCategoryId, amount }) => ({ feeCategoryId, amount })),
  ];
  const selectedTotal = sumFeeAmounts(selectedItems, item => item.amount);
  const paymentTotal = partial ? (Number.isFinite(Number(partial)) ? Number(partial) : 0) : selectedTotal;
  const invalidAmount = !(paymentTotal > 0 && paymentTotal <= selectedTotal) ||
    (!!partial && !/^\d+(?:\.\d{1,2})?$/.test(partial));
  const items = allocateCollection(selectedItems, invalidAmount ? 0 : paymentTotal);

  const handleCollect = async () => {
    if (readOnly || !ledger || !paymentDate || loadingLedger || paymentPending.current) return;
    if (invalidAmount) return toast.error("Enter an amount within the selected balance, with up to two decimal places.");
    if (items.length === 0) { toast.error("Select months or fees to collect"); return; }

    const payload = { studentId: ledger.student.id, academicYearId: activeYear.id, paymentDate, paymentMethod, receivedFrom: receivedFrom.trim(), noticeReference: selectedNotice || undefined, externalReceipt: externalReceipt.trim() || undefined, items };
    const signature = JSON.stringify(payload);
    if (paymentRequest.current?.signature !== signature) {
      paymentRequest.current = { signature, key: crypto.randomUUID() };
    }
    paymentPending.current = true;
    setSaving(true);
    try {
      const result = await api.post<{ receiptNumber: string; totalAmount: number }>(
        "/fees/payments/bulk", { ...payload, requestKey: paymentRequest.current.key },
      );
      setExternalReceipt(""); setPartial("");
      setReceipt({ ...result, studentName: ledger.student.name, paymentDate });
      setReceivedFrom("");
      setPayMonths([]); setPayFixed([]);
      paymentRequest.current = null;
      await Promise.allSettled([
        reloadLedger(),
        reloadOverview(), reloadNotices(),
        mutate(key => typeof key === "string" && (key.startsWith("/accounting/") || key.startsWith("/accountant-reports/"))),
      ]);
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : "Unable to save changes.");
      await Promise.allSettled([reloadLedger(), reloadOverview()]);
    } finally {
      paymentPending.current = false;
      setSaving(false);
    }
  };

  const totalCollected = sumFeeAmounts(overview, student => student.totalPaid);
  const totalPending = sumFeeAmounts(overview, student => Math.max(0, student.balance));

  return (
    <div>
      {!readOnly && !receipt && <div className="card mb-3 flex flex-wrap items-center gap-4 p-3">
        <BSDatePicker label="Due date for new notices (BS)" value={dueDate} onChange={setDueDate} />
        <p className="text-xs text-slate-600">Optional. Reprints keep their existing date. Use Fee Notices to make a revision.</p>
      </div>}
      {/* Receipt notification */}
      {receipt && (
        <div className="card p-4 mb-4 border-2 border-emerald-300 bg-emerald-50">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <Receipt size={20} className="text-emerald-600" />
              <div>
                <p className="font-semibold text-emerald-800">Payment Recorded — {receipt.receiptNumber}</p>
                <p className="text-xs text-emerald-600">{receipt.studentName} • Rs {formatFeeAmount(receipt.totalAmount)} • {receipt.paymentDate}</p>
              </div>
            </div>
            <div className="flex gap-2">
              {printableReceipt?.printAllowed === false ? (
                <span className="text-xs">{printableReceipt.externalReceipt ? "External receipt · " + printableReceipt.externalReceipt : "Internal record only"}</span>
              ) : printError ? (
                <button onClick={() => void retryReceipt()} className="btn-outline text-xs">Retry loading print copy</button>
              ) : (
                <button disabled={!printableReceipt} onClick={() => printableReceipt && import("@/lib/feePrintUtils").then(({ printReceipt }) => printReceipt(printableReceipt))} className="btn-primary text-xs"><Printer size={14} /> Print Receipt</button>
              )}
              <button onClick={() => setReceipt(null)} className="btn-ghost text-xs"><X size={14} /></button>
            </div>
          </div>
        </div>
      )}

      {openStudentId && !ledger && (loadingLedger || ledgerError) && (
        <div className="card mb-4 p-4 text-sm">
          <button className="underline" onClick={handleCloseLedger}>Back to class list</button>
          {ledgerError ? <><p role="alert">Could not load this student’s fee ledger.</p><button type="button" className="mt-2 underline" onClick={() => void reloadLedger()}>Retry</button></> : <p role="status">Loading fee ledger…</p>}
        </div>
      )}

      {/* Student Ledger View */}
      {ledger && !receipt && (
        <div>
          <div className="flex items-center justify-between mb-4">
            <button onClick={handleCloseLedger} className="flex items-center gap-1 text-sm text-primary hover:underline"><ArrowLeft size={16} /> Back to class list</button>
            <div className="flex flex-wrap gap-2">
              <select aria-label="Notice month" className="rounded border px-2 text-sm" value={currentMonth} onChange={e => setCurrentMonth(e.target.value)}>
                {nepaliMonths.map((month, i) => <option disabled={i < nepaliMonths.indexOf(ledger.feeStartMonth)} key={month}>{month}</option>)}
              </select>
              <button disabled={printing || nepaliMonths.indexOf(currentMonth) < nepaliMonths.indexOf(ledger.feeStartMonth)} onClick={() => void printNotices("single")} className="btn-outline text-xs"><FileText size={14} /> {readOnly ? "Preview" : "Issue / reprint"} Fee Notice</button></div>
          </div>

          {noticeError && <p role="alert">Could not load notice history.</p>}
          {!!notices?.length && <div className="card mb-4 p-4">
            <label className="label">Fee notice history · original amounts
              <select className="input mt-1" value={selectedNotice} onChange={event => {
                setSelectedNotice(event.target.value);
                const selected = notices.find(n => n.reference === event.target.value);
                if (selected) setCurrentMonth(selected.month);
              }}>
                <option value="">Automatically match each fee to its latest notice</option>
                {notices.map(n => <option key={n.reference} value={n.reference}>{n.reference} · {n.month} · Rs {formatFeeAmount(n.snapshot.grandTotal)} · {n.snapshot.noticeDate} · {n.status} · Rs {formatFeeAmount(n.remaining)} left</option>)}
              </select>
            </label>
            {selectedNotice && <button className="btn-outline mt-2 text-xs" onClick={async () => {
              const selected = notices.find(n => n.reference === selectedNotice);
              if (selected) (await import("@/lib/feePrintUtils")).printInvoice(selected.snapshot);
            }}>Reprint {selectedNotice}</button>}
            <p className="mt-2 text-xs text-slate-600">Select outstanding fees below. The chosen reference applies to matching fees only. Reprints show the original amount.</p>
          </div>}
          <div className="card p-4 mb-4">
            <div className="flex items-center justify-between">
              <div><h2 className="font-display font-bold text-primary text-lg">{ledger.student.name}</h2><p className="text-sm text-gray-500">{ledger.student.className} — Section {ledger.student.section} {ledger.student.rollNo ? `• Roll ${ledger.student.rollNo}` : ""}</p></div>
              {!readOnly && <div className="text-right"><p className="text-xs text-gray-500">Payment Total</p><p className="text-lg font-bold text-primary">Rs {formatFeeAmount(paymentTotal)}</p></div>}
            </div>
            <div className="mt-3 border-t pt-3 text-sm text-slate-600">
              Fees start in <strong>{ledger.feeStartMonth}</strong>
              {!readOnly && <details key={ledger.student.id + ledger.feeStartMonth} className="mt-1">
                <summary className="cursor-pointer text-xs text-primary">Correct start month</summary>
                <form className="mt-3 flex flex-wrap gap-2" onSubmit={async event => {
                  event.preventDefault();
                  const data = new FormData(event.currentTarget);
                  if (saving || data.get("month") === ledger.feeStartMonth) return;
                  setSaving(true);
                  try {
                    await api.put(`/fees/student-ledger/${ledger.student.id}/fee-start`, {
                      academicYearId: activeYear.id, previousMonth: ledger.feeStartMonth,
                      feeStartMonth: data.get("month"), reason: data.get("reason"),
                    });
                    setPayMonths([]); setPayFixed([]); setPartial(""); setSelectedNotice("");
                    await mutate(key => typeof key === "string" && (key.startsWith("/fees/") || key.startsWith("/accountant/")));
                    toast.success("Fee start updated");
                  } catch (err) { toast.error(err instanceof Error ? err.message : "Could not update fee start"); }
                  finally { setSaving(false); }
                }}>
                  <select name="month" aria-label="Corrected start month" defaultValue={ledger.feeStartMonth} className="rounded border px-2">
                    {nepaliMonths.map(month => <option key={month}>{month}</option>)}
                  </select>
                  <input className="input flex-1" name="reason" required maxLength={500} placeholder="Reason for correction" aria-label="Reason for correction"/>
                  <button disabled={saving} className="btn-primary text-xs">Save correction</button>
                  <p className="w-full text-xs">This changes dues for this school year. Review issued notices separately.</p>
                </form>
              </details>}
            </div>
          </div>

          {Boolean(ledger.unappliedScholarships?.length) && (
            <p className="mb-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
              Unapplied scholarship for {ledger.unappliedScholarships?.map(({ name }) => name).join(", ")}. That fee category is not billed to this student.
            </p>
          )}

          <div className={`grid items-start gap-4 ${readOnly ? "" : "lg:grid-cols-[minmax(0,1fr)_19rem]"}`}>
            <div className="min-w-0 space-y-4">
              <section className="card overflow-hidden">
                <div className="border-b bg-gray-50 px-4 py-3">
                  <h3 className="text-sm font-semibold text-primary">Monthly Fees</h3>
                  {!readOnly && <p className="mt-1 text-xs text-slate-600">Select unpaid months, including future months in this academic year.</p>}
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4">
                  {ledger.monthGrid.map((entry) => {
                    if (entry.status === "NOT_APPLICABLE") return (
                      <button key={entry.month} type="button" disabled className="border-b border-r border-slate-200 bg-slate-50 p-4 text-left text-slate-500">
                        <span className="block text-sm font-semibold">{entry.month}</span>
                        <span className="text-xs">Not applicable</span>
                      </button>
                    );
                    const isSelected = payMonths.includes(entry.month);
                    const remaining = sumFeeAmounts(entry.categories, ({ amount, paid }) => remainingFee(amount, paid));
                    const isFuture = entry.monthIndex > calendarMonthIndex;
                    const label = !remaining ? (entry.totalDue > 0 ? "Paid" : "No fee") : isFuture ? "Advance payment" : entry.monthIndex === calendarMonthIndex ? "Due this month" : "Overdue";
                    const statusColor = !remaining ? "text-emerald-700" : isFuture ? "text-blue-700" : entry.monthIndex === calendarMonthIndex ? "text-amber-800" : "text-red-700";
                    return (
                      <button key={entry.month} type="button" disabled={readOnly || !remaining || saving} aria-pressed={isSelected}
                        onClick={() => togglePayMonth(entry.month)}
                        className={`relative space-y-1 border-b border-r border-slate-100 p-3 text-left focus-visible:z-10 focus-visible:outline-2 focus-visible:outline-primary disabled:cursor-default ${isSelected ? "bg-blue-50 ring-2 ring-inset ring-primary" : remaining ? "bg-white hover:bg-slate-50" : "bg-slate-50"}`}>
                        <span className="flex items-center justify-between gap-1 text-sm font-semibold text-primary">{entry.month}{isSelected && <Check size={14} aria-hidden />}</span>
                        <span className={`block text-xs font-medium ${statusColor}`}>{label}</span>
                        {remaining > 0 && <span className="block text-sm font-bold text-slate-900">Rs {formatFeeAmount(remaining)}</span>}
                        {entry.categories.map((category, index) => (
                          <span key={`${category.categoryId}-${index}`} className="block text-xs text-slate-600">
                            {category.categoryName} · Rs {formatFeeAmount(category.amount)}
                            <ScholarshipReduction fee={category} />
                          </span>
                        ))}
                      </button>
                    );
                  })}
                </div>
              </section>

              {ledger.fixedFees.length > 0 && (
                <section className="card overflow-hidden">
                  <h3 className="border-b bg-gray-50 px-4 py-3 text-sm font-semibold text-primary">Annual / One-time Fees</h3>
                  <ul className="divide-y divide-slate-100">
                    {ledger.fixedFees.map((fee) => {
                      const remaining = remainingFee(fee.amount, fee.paid);
                      const isSelected = payFixed.some(({ categoryId }) => categoryId === fee.categoryId);
                      return (
                        <li key={fee.categoryId}>
                          <button type="button" disabled={readOnly || remaining <= 0 || saving} aria-pressed={isSelected}
                            onClick={() => togglePayFixed(fee.categoryId, remaining)}
                            className={`flex w-full justify-between gap-2 px-4 py-2.5 text-left text-sm ${isSelected ? "bg-blue-50 ring-2 ring-inset ring-primary" : "enabled:hover:bg-slate-50"}`}>
                            <span className="font-medium">{fee.categoryName}{fee.dueMonth && <span className="block text-xs text-slate-600">Due in {fee.dueMonth}</span>}<ScholarshipReduction fee={fee} /></span>
                            <span className={remaining > 0 ? "font-semibold text-primary" : "font-semibold text-emerald-700"}>{remaining > 0 ? `Rs ${formatFeeAmount(remaining)}` : "Paid"}</span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              )}
            </div>

            {!readOnly && <aside className="card p-4 lg:sticky lg:top-4">
              <h3 className="text-sm font-semibold text-primary">Payment Summary</h3>
              {selectedItems.length === 0 ? (
                <p className="mt-2 text-sm text-slate-600">Select months or fees to collect.</p>
              ) : (
                <>
                  <ul className="my-3 divide-y divide-slate-100 border-y border-slate-100 text-sm">
                    {selectedMonths.map(({ month, inAdvance, items }) => (
                      <li key={month} className="flex justify-between gap-2 py-2">
                        <span>{month}{inAdvance && <span className="block text-xs font-medium text-blue-700">Advance payment</span>}</span>
                        <strong>Rs {formatFeeAmount(sumFeeAmounts(items, item => item.amount))}</strong>
                      </li>
                    ))}
                    {selectedFixed.map(({ feeCategoryId, label, amount }) => (
                      <li key={feeCategoryId} className="flex justify-between gap-2 py-2">
                        <span>{label}</span><strong>Rs {formatFeeAmount(amount)}</strong>
                      </li>
                    ))}
                  </ul>
                  <div className="grid gap-3">
                    <label className="label">Amount received (Rs)
                      <input className="input mt-1 w-full" inputMode="decimal" value={partial} placeholder={selectedTotal.toFixed(2)} onChange={e => setPartial(e.target.value)} />
                    </label>
                    <p className="text-xs text-slate-600">Leave blank to collect the full selection. Partial payments cover the selected months in calendar order, then other fees.</p>
                    {invalidAmount && <p role="alert" className="text-sm text-red-700">Enter a positive amount up to Rs {formatFeeAmount(selectedTotal)}.</p>}
                    <label className="label">External receipt no. (optional)
                      <input className="input mt-1 w-full" maxLength={100} value={externalReceipt} onChange={e => setExternalReceipt(e.target.value)} />
                    </label>
                    <div><p className="label">Payment date</p><BSDatePicker value={paymentDate} onChange={setPaymentDate} /></div>
                    <label className="label">Payment method
                      <select className="input mt-1 w-full" value={paymentMethod} onChange={(event) => setPaymentMethod(event.target.value)}>
                        <option value="CASH">Cash</option><option value="BANK">Bank</option><option value="ONLINE">Online</option>
                      </select>
                    </label>
                    <label className="label">Received from <span className="font-normal text-slate-500">(optional)</span>
                      <input className="input mt-1 w-full" value={receivedFrom}
                        maxLength={120} placeholder="Parent or guardian name" disabled={saving}
                        onChange={event => setReceivedFrom(event.target.value)} />
                    </label>
                    <div className="hidden items-center justify-between gap-2 border-t border-slate-100 pt-3 lg:flex">
                      <span className="text-sm text-slate-600">Total</span><strong className="text-xl text-primary">Rs {formatFeeAmount(paymentTotal)}</strong>
                    </div>
                    <button type="button" onClick={handleCollect} disabled={saving || !paymentDate || invalidAmount} className="btn-primary hidden justify-center text-sm lg:flex">
                      <Receipt size={16} />{saving ? "Processing..." : "Record Payment"}
                    </button>
                  </div>
                </>
              )}
            </aside>}
          </div>

          {!readOnly && items.length > 0 && (
            <div className="sticky bottom-0 z-10 mt-3 flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white p-3 shadow-sm lg:hidden">
              <div><p className="text-xs text-slate-600">Payment Total</p><strong className="text-lg text-primary">Rs {formatFeeAmount(paymentTotal)}</strong></div>
              <button type="button" onClick={handleCollect} disabled={saving || !paymentDate || invalidAmount} className="btn-primary text-sm">
                <Receipt size={16} />{saving ? "Processing..." : "Record Payment"}
              </button>
            </div>
          )}

          {/* Recent Payments */}
          {ledger.recentPayments.length > 0 && (
            <div className="card overflow-hidden">
              <div className="px-4 py-2 bg-gray-50 border-b"><h3 className="text-sm font-semibold text-primary">Recent Payments</h3></div>
              <div className="overflow-x-auto"><table className="w-full text-xs"><thead><tr className="table-header"><th className="text-left px-4 py-2">Date</th><th className="text-left px-4 py-2">Category</th><th className="text-left px-4 py-2">Month</th><th className="text-right px-4 py-2">Amount</th><th className="text-left px-4 py-2">Receipt</th></tr></thead>
              <tbody>{ledger.recentPayments.map((p, i: number) => (<tr key={i} className="border-t border-gray-100"><td className="px-4 py-2">{p.paymentDate}</td><td className="px-4 py-2">{p.category}</td><td className="px-4 py-2 text-gray-500">{p.paidMonth || "—"}</td><td className="px-4 py-2 text-right">Rs {formatFeeAmount(p.amount)}</td><td className="px-4 py-2 text-gray-400">{p.receiptNumber}{p.noticeReference && <div>{p.noticeReference}</div>}{p.externalReceipt && <div>External receipt {p.externalReceipt}</div>}</td></tr>))}</tbody></table></div>
            </div>
          )}
        </div>
      )}

      {/* Section Overview */}
      {!ledger && !receipt && !openStudentId && (
        <div>
          <form className="card mb-4 flex flex-wrap items-end gap-3 p-4" onSubmit={event => { event.preventDefault(); void findNotice(); }}>
            <label className="label flex-1">Fee notice reference
              <input className="input mt-1 w-full" placeholder="FN-2083-02-000125" value={noticeQuery} onChange={event => setNoticeQuery(event.target.value)} />
            </label>
            <button className="btn-outline" disabled={!noticeQuery.trim()}>Find notice</button>
          </form>
          <div className="flex gap-4 mb-4">
            <div className="flex-1"><label className="label">Grade</label><select className="input" value={selectedGrade} onChange={(e) => handleGradeChange(e.target.value)}><option value="">Select</option>{grades.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</select></div>
            <div className="flex-1"><label className="label">Section</label><select className="input" value={selectedSection} onChange={(e) => handleSectionChange(e.target.value)}><option value="">Select</option>{sections.map((s) => <option key={s.id} value={s.id}>Section {s.name}</option>)}</select></div>
            <div className="flex-1"><label className="label">Notice Month</label><select className="input" value={currentMonth} onChange={(e) => handleMonthChange(e.target.value)}>{nepaliMonths.map((m) => <option key={m} value={m}>{m}</option>)}</select></div>
          </div>

          {overview.length > 0 && (
            <div className="flex gap-4 mb-4">
              <div className="card p-3 flex-1 text-center"><p className="text-xs text-gray-500">Collected</p><p className="text-lg font-bold text-emerald-600">Rs {formatFeeAmount(totalCollected)}</p></div>
              <div className="card p-3 flex-1 text-center"><p className="text-xs text-gray-500">Pending (up to {currentMonth})</p><p className="text-lg font-bold text-red-600">Rs {formatFeeAmount(totalPending)}</p></div>
              <div className="card p-3 flex-none flex items-center gap-2">
                <button disabled={printing} onClick={() => void printNotices("compact")} className="btn-outline text-xs whitespace-nowrap"><Printer size={14} /> 4 per Page</button>
                <button disabled={printing} onClick={() => void printNotices("individual")} className="btn-ghost text-xs whitespace-nowrap"><Printer size={14} /> Individual</button>
              </div>
            </div>
          )}

          {loadingOverview && <div className="card p-8 text-center text-gray-400 animate-pulse">Loading...</div>}

          {!loadingOverview && overview.length > 0 && (
            <div className="card overflow-hidden">
              <div className="overflow-x-auto"><table className="w-full text-sm">
                <thead><tr className="table-header"><th className="text-left px-4 py-2">Roll</th><th className="text-left px-4 py-2">Student</th><th className="text-left px-4 py-2">Paid Up To</th><th className="text-right px-4 py-2">Due</th><th className="text-right px-4 py-2">Paid</th><th className="text-right px-4 py-2">Balance</th><th className="w-12"></th></tr></thead>
                <tbody>{overview.map((s) => (
                  <tr key={s.id} onClick={() => handleOpenLedger(s.id)} className="border-t border-gray-100 hover:bg-surface cursor-pointer transition-colors">
                    <td className="px-4 py-2 text-gray-400">{s.rollNo || "—"}</td>
                    <td className="px-4 py-2 font-medium text-primary">{s.name}</td>
                    <td className="px-4 py-2"><span className={`text-xs px-2 py-0.5 rounded-full ${s.paidUpTo !== "—" ? "bg-emerald-50 text-emerald-700" : "bg-red-50 text-red-600"}`}>{s.paidUpTo}</span></td>
                    <td className="px-4 py-2 text-right text-gray-500">Rs {formatFeeAmount(s.totalDueUpToNow)}</td>
                    <td className="px-4 py-2 text-right text-emerald-600">Rs {formatFeeAmount(s.paidAgainstDue ?? s.totalPaid)}</td>
                    <td className="px-4 py-2 text-right font-semibold text-red-600">{s.beforeFeeStart ? <span className="text-slate-500">Not applicable</span> : s.balance > 0 ? `Rs ${formatFeeAmount(s.balance)}` : <span className="text-emerald-600">Clear</span>}</td>
                    <td className="px-4 py-2"><ChevronRight size={14} className="text-gray-300" /></td>
                  </tr>))}</tbody>
              </table></div>
            </div>
          )}
          {selectedSection && !loadingOverview && overview.length === 0 && <div className="card p-8 text-center text-gray-400">No students or fee structure not set.</div>}
          {!selectedSection && <div className="card p-8 text-center text-gray-400">Select grade, section, and notice month.</div>}
        </div>
      )}
    </div>
  );
}
