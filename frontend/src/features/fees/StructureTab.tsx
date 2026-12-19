import { formatFeeAmount, sumFeeAmounts } from "@/lib/feeAmounts";
import { useState } from "react";
import useSWR from "swr";
import { api } from "@/lib/api";
import toast from "react-hot-toast";
import { Plus, Save, Trash2 } from "lucide-react";
import { getCurrentBSMonthName } from "@/lib/bsDate";
import { useConfirm } from "@/components/ui/ConfirmDialog";
import type { FeeCategory, Grade, FeeStructure } from "./feeTypes";
import { EffectiveMonthSelect } from "./EffectiveMonthSelect";

interface ExamType { id: string; name: string }

const frequencies = [
  { value: "MONTHLY", label: "Monthly (×12)" }, { value: "ANNUAL", label: "Annual (×1)" },
  { value: "ONE_TIME", label: "One-Time" }, { value: "PER_EXAM", label: "Per Exam" },
];

export function StructureTab({ activeYear, categories, grades, examTypes, readOnly }: { activeYear: { id: string }; categories: FeeCategory[]; grades: Grade[]; examTypes: ExamType[]; readOnly?: boolean }) {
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
