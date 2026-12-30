"use client";
import { useState, useEffect } from "react";
import { api, getErrorMessage } from "@/lib/api";
import toast from "react-hot-toast";
import { Copy } from "lucide-react";
import { useConfirm } from "@/components/ui/ConfirmDialog";

interface AcademicYear { id: string; yearBS: string; isActive: boolean }
interface Grade { id: string; name: string; displayOrder: number; sections: Section[] }
interface Section { id: string; name: string }
export default function PromotionPage() {
  const confirm = useConfirm();
  const [years, setYears] = useState<AcademicYear[]>([]);
  const [sourceYear, setSourceYear] = useState("");
  const [targetYear, setTargetYear] = useState("");
  const [targetGrades, setTargetGrades] = useState<Grade[]>([]);
  const [loading, setLoading] = useState(true);
  const [copying, setCopying] = useState(false);

  useEffect(() => {
    (async () => {
      try {
        const y = await api.get<AcademicYear[]>("/academic-years");
        setYears(y);
      } catch (err) { console.error(err); } finally { setLoading(false); }
    })();
  }, []);

  const handleSourceYearChange = (yearId: string) => setSourceYear(yearId);

  const handleTargetYearChange = async (yearId: string) => {
    setTargetYear(yearId);
    try {
      const g = await api.get<Grade[]>(`/grades?academicYearId=${yearId}`);
      setTargetGrades(g);
    } catch { setTargetGrades([]); }
  };

  const handleCopyStructure = async () => {
    if (!sourceYear || !targetYear) return;
    if (!await confirm({ title: "Copy academic structure", message: "This will copy all grades, sections, subjects, exam types, and grading policies to the target year.", confirmLabel: "Copy", variant: "warning" })) return;
    setCopying(true);
    try {
      const result = await api.post<{ message: string }>("/promotion/copy-structure", { sourceYearId: sourceYear, targetYearId: targetYear });
      toast.success(result.message);
      handleTargetYearChange(targetYear);
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally { setCopying(false); }
  };

  if (loading) return <div className="card p-8 text-center text-gray-400">Loading...</div>;

  return (
    <div>
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-2xl font-display font-bold text-primary">Academic Year Setup</h1>
          <p className="text-sm text-gray-500 mt-1">Copy the previous academic structure. Re-admissions are handled in Admissions.</p>
        </div>
      </div>

      <div className="card p-5 mb-6">
        <h2 className="font-semibold text-primary mb-3">Select Academic Years</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 sm:gap-6">
          <div>
            <label className="label">Source Year (copy from)</label>
            <select className="input" value={sourceYear} onChange={(e) => handleSourceYearChange(e.target.value)}>
              <option value="">Select Year</option>
              {years.map((y) => (
                <option key={y.id} value={y.id}>{y.yearBS} B.S. {y.isActive ? "(Active)" : ""}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="label">Target Year (copy to)</label>
            <select className="input" value={targetYear} onChange={(e) => handleTargetYearChange(e.target.value)}>
              <option value="">Select Year</option>
              {years.filter((y) => y.id !== sourceYear).map((y) => (
                <option key={y.id} value={y.id}>{y.yearBS} B.S. {y.isActive ? "(Active)" : ""}</option>
              ))}
            </select>
          </div>
        </div>

        {sourceYear && targetYear && targetGrades.length === 0 && (
          <div className="mt-4 p-3 bg-amber-50 border border-amber-200 rounded-lg">
            <p className="text-xs text-amber-700 mb-2">The target year has no grades or sections yet. Copy the structure from the source year first.</p>
            <button onClick={handleCopyStructure} disabled={copying} className="btn-primary text-xs">
              <Copy size={14} /> {copying ? "Copying..." : "Copy Structure from Source Year"}
            </button>
          </div>
        )}

        {targetGrades.length > 0 && (
          <p className="mt-3 text-xs text-emerald-600">✓ Target year has {targetGrades.length} grades ready</p>
        )}
      </div>

      {sourceYear && targetYear && targetGrades.length > 0 && <div className="card p-5"><h2 className="font-semibold text-primary">Returning students</h2><p className="text-sm text-slate-600 mt-2">Once the new academic year is active, Admissions will automatically suggest the next grade for each returning student. The accountant can choose to repeat the same grade. No separate promotion approval is required.</p></div>}
    </div>
  );
}
