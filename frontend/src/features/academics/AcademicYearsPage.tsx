"use client";
import { useState, useEffect, useCallback } from "react";
import { useSWRConfig } from "swr";
import { ACTIVE_YEAR_KEY, syncActiveYearCache } from "./academicYearCache";
import { api, getErrorMessage } from "@/lib/api";
import toast from "react-hot-toast";
import { Plus, Trash2, Star } from "lucide-react";
import { useConfirm } from "@/components/ui/ConfirmDialog";

interface AcademicYear {
  id: string;
  yearBS: string;
  startDate?: string;
  endDate?: string;
  isActive: boolean;
  _count: { grades: number };
}

export default function AcademicYearsPage() {
  const confirm = useConfirm();
  const { mutate } = useSWRConfig();
  const [years, setYears] = useState<AcademicYear[]>([]);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({ yearBS: "", startDate: "", endDate: "" });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState("");

  const fetchYears = useCallback(async (afterMutation = false) => {
    setLoading(true);
    setLoadError("");
    try {
      const latest = await api.get<AcademicYear[]>("/academic-years");
      // Populate the shared active-year cache even if no consumer is mounted.
      // Reuse the authoritative list rather than making another API request.
      await syncActiveYearCache(latest, mutate);
      setYears(latest);
    } catch (err) {
      setLoadError(getErrorMessage(err, "Could not load academic years"));
      // A completed write followed by a failed refresh must not pin an old year.
      if (afterMutation) await mutate(ACTIVE_YEAR_KEY, undefined, { revalidate: true }).catch(() => {});
    } finally { setLoading(false); }
  }, [mutate]);

  useEffect(() => { void fetchYears(); }, [fetchYears]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving || loading || loadError) return;
    setSaving(true);
    try {
      await api.post("/academic-years", { ...form, isActive: !years.some(year => year.isActive) });
      toast.success("Academic year created");
      setShowForm(false);
      setForm({ yearBS: "", startDate: "", endDate: "" });
      await fetchYears(true);
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally { setSaving(false); }
  };

  const setActive = async (id: string) => {
    if (saving || loading || loadError) return;
    setSaving(true);
    try {
      await api.put(`/academic-years/${id}`, { isActive: true });
      toast.success("Active year updated");
      await fetchYears(true);
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally { setSaving(false); }
  };

  const handleDelete = async (year: AcademicYear) => {
    if (saving || loading || loadError) return;
    const phrase = `delete ${year.yearBS} year record`;
    if (!await confirm({ title: `Delete ${year.yearBS} B.S. academic year?`, message: `All associated data for ${year.yearBS} B.S., including grades, students and marks, will be permanently removed. This cannot be undone.`, confirmLabel: "Delete", variant: "danger", typeToConfirm: phrase })) return;
    setSaving(true);
    try {
      await api.delete(`/academic-years/${year.id}`, { confirm: phrase });
      toast.success("Deleted");
      await fetchYears(true);
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally { setSaving(false); }
  };

  return (
    <div>
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-2xl font-display font-bold text-primary">Academic Years</h1>
          <p className="text-sm text-gray-500 mt-1">Manage Bikram Sambat academic years</p>
        </div>
        <button onClick={() => setShowForm(!showForm)} disabled={loading || saving || !!loadError} className="btn-primary">
          <Plus size={16} /> Add Year
        </button>
      </div>

      {showForm && (
        <div className="card p-5 mb-6">
          <form onSubmit={handleCreate} className="flex flex-wrap gap-4 items-end">
            <div className="flex-1 min-w-[140px]">
              <label className="label">Year (BS)</label>
              <input className="input" placeholder="e.g. 2082" value={form.yearBS} onChange={(e) => setForm({ ...form, yearBS: e.target.value })} required />
            </div>
            <div className="flex-1 min-w-[140px]">
              <label className="label">Start Date</label>
              <input className="input" placeholder="2082/01/01" value={form.startDate} onChange={(e) => setForm({ ...form, startDate: e.target.value })} />
            </div>
            <div className="flex-1 min-w-[140px]">
              <label className="label">End Date</label>
              <input className="input" placeholder="2082/12/30" value={form.endDate} onChange={(e) => setForm({ ...form, endDate: e.target.value })} />
            </div>
            <div className="flex gap-2">
              <button type="submit" disabled={loading || saving || !!loadError} className="btn-primary">Save</button>
              <button type="button" onClick={() => setShowForm(false)} className="btn-ghost">Cancel</button>
            </div>
          </form>
        </div>
      )}

      <div className="card overflow-hidden">
        <div className="overflow-x-auto"><table className="w-full text-sm">
          <thead>
            <tr className="table-header">
              <th className="text-left px-5 py-3">Year (BS)</th>
              <th className="text-left px-5 py-3">Period</th>
              <th className="text-center px-5 py-3">Grades</th>
              <th className="text-center px-5 py-3">Status</th>
              <th className="text-right px-5 py-3">Actions</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr><td colSpan={5} className="text-center py-8 text-gray-400">Loading...</td></tr>
            ) : loadError ? (
              <tr><td colSpan={5} className="p-5 text-center text-red-700" role="alert">{loadError} <button type="button" className="underline text-teal-700" onClick={() => void fetchYears()}>Retry</button></td></tr>
            ) : years.length === 0 ? (
              <tr><td colSpan={5} className="text-center py-8 text-gray-400">No academic years yet</td></tr>
            ) : (
              years.map((y) => (
                <tr key={y.id} className="border-t border-gray-100 hover:bg-surface transition-colors">
                  <td className="px-5 py-3 font-semibold text-primary">{y.yearBS} B.S.</td>
                  <td className="px-5 py-3 text-gray-500">{y.startDate && y.endDate ? `${y.startDate} – ${y.endDate}` : "—"}</td>
                  <td className="px-5 py-3 text-center">{y._count.grades}</td>
                  <td className="px-5 py-3 text-center">
                    {y.isActive ? (
                      <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 bg-emerald-50 px-2 py-1 rounded-full">
                        <Star size={12} fill="currentColor" /> Active
                      </span>
                    ) : (
                      <button onClick={() => setActive(y.id)} disabled={saving || loading} className="text-xs text-gray-400 hover:text-primary transition-colors">
                        Set Active
                      </button>
                    )}
                  </td>
                  <td className="px-5 py-3 text-right">
                    <button type="button" onClick={() => handleDelete(y)} disabled={saving || loading} aria-label={`Delete ${y.yearBS} academic year`} className="p-1.5 hover:bg-red-50 rounded-lg text-gray-400 hover:text-red-600 transition-all">
                      <Trash2 size={15} />
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table></div>
      </div>
    </div>
  );
}
