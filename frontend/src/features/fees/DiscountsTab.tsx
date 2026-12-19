import { formatFeeAmount } from "@/lib/feeAmounts";
import { useState } from "react";
import useSWR, { useSWRConfig } from "swr";
import { api } from "@/lib/api";
import toast from "react-hot-toast";
import { Trash2 } from "lucide-react";
import { getCurrentBSMonthName } from "@/lib/bsDate";
import type { FeeCategory, Grade, LedgerData } from "./feeTypes";
import { EffectiveMonthSelect } from "./EffectiveMonthSelect";
import { studentLedgerPath } from "./feePaths";

interface Scholarship {
  id: string;
  feeCategory: FeeCategory;
  discountType: "PERCENTAGE" | "FLAT";
  overrideAmount: number;
  discountPercent: number | null;
  reason: string | null;
}

const blankScholarship = { feeCategoryId: "", discountType: "PERCENTAGE", amount: "", reason: "" };

export function DiscountsTab({ activeYear, grades, readOnly }: { activeYear: { id: string }; grades: Grade[]; readOnly?: boolean }) {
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
