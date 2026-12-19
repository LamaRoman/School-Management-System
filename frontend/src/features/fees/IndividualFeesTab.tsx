import { formatFeeAmount } from "@/lib/feeAmounts";
import { useState } from "react";
import useSWR from "swr";
import { api } from "@/lib/api";
import toast from "react-hot-toast";
import { Trash2 } from "lucide-react";
import { getCurrentBSMonthName } from "@/lib/bsDate";
import type { FeeCategory, Grade, FeeStructure } from "./feeTypes";
import { EffectiveMonthSelect } from "./EffectiveMonthSelect";

const emptyIndividualFee = { feeCategoryId: "", amount: "", frequency: "MONTHLY" };

export function IndividualFeesTab({ activeYear, categories, grades, readOnly }: { activeYear: { id: string }; categories: FeeCategory[]; grades: Grade[]; readOnly?: boolean }) {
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
