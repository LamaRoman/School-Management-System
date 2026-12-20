import { useState } from "react";
import { api } from "@/lib/api";
import { formatFeeAmount } from "@/lib/feeAmounts";
import { BS_MONTH_NAMES, getCurrentBSMonthName } from "@/lib/bsDate";
import { useGrades, type AcademicYear } from "@/hooks/useReferenceData";

interface DefaulterReportData {
  defaulters?: {
    studentId: string;
    studentName: string;
    className: string;
    section: string;
    guardianPhone: string;
    expectedUpTo: number;
    totalPaid: number;
    balance: number;
    monthsPending: number;
  }[];
  summary: { totalStudents: number; totalDefaulters: number; totalDue: number };
}

export function DefaulterReport({ activeYear, onBack }: { activeYear: AcademicYear; onBack: () => void }) {
  const { grades } = useGrades();
  const [selectedGrade, setSelectedGrade] = useState("");
  const [currentMonth, setCurrentMonth] = useState(getCurrentBSMonthName());
  const [data, setData] = useState<DefaulterReportData | null>(null);
  const [loading, setLoading] = useState(false);

  const fetchData = async () => {
    setLoading(true);
    try {
      let url = `/accountant-reports/defaulters?academicYearId=${activeYear.id}&currentMonth=${currentMonth}`;
      if (selectedGrade) url += `&gradeId=${selectedGrade}`;
      const result = await api.get<DefaulterReportData>(url);
      setData(result);
    } catch { setData(null); } finally { setLoading(false); }
  };

  return (
    <div>
      <button onClick={onBack} className="text-sm text-primary hover:underline mb-4">← Back to Fee Reports</button>
      <h1 className="text-2xl font-display font-bold text-primary mb-4">Fee Defaulter Report</h1>

      <div className="card p-4 mb-4">
        <div className="flex gap-3 items-end">
          <div className="flex-1"><label className="label">Grade (optional)</label><select className="input" value={selectedGrade} onChange={(e) => setSelectedGrade(e.target.value)}><option value="">All Grades</option>{grades.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</select></div>
          <div className="flex-1"><label className="label">Up To Month</label><select className="input" value={currentMonth} onChange={(e) => setCurrentMonth(e.target.value)}>{BS_MONTH_NAMES.map((m) => <option key={m} value={m}>{m}</option>)}</select></div>
          <button onClick={fetchData} className="btn-primary text-sm">Generate</button>
        </div>
      </div>

      {loading && <div className="card p-8 text-center text-gray-400 animate-pulse">Generating...</div>}

      {!loading && data && (
        <>
          <div className="flex gap-4 mb-4">
            <div className="card p-3 flex-1 text-center"><p className="text-2xl font-bold text-red-600">{data.summary?.totalDefaulters}</p><p className="text-xs text-gray-500">Defaulters</p></div>
            <div className="card p-3 flex-1 text-center"><p className="text-2xl font-bold text-red-600">Rs {formatFeeAmount(data.summary?.totalDue ?? 0)}</p><p className="text-xs text-gray-500">Total Due</p></div>
            <div className="card p-3 flex-1 text-center"><p className="text-2xl font-bold text-primary">{data.summary?.totalStudents}</p><p className="text-xs text-gray-500">Total Students</p></div>
          </div>

          {data.defaulters && data.defaulters.length > 0 ? (
            <div className="card overflow-hidden">
              <table className="w-full text-xs">
                <thead><tr className="table-header"><th className="text-left px-3 py-2">Student</th><th className="text-left px-3 py-2">Class</th><th className="text-left px-3 py-2">Phone</th><th className="text-right px-3 py-2">Expected</th><th className="text-right px-3 py-2">Paid</th><th className="text-right px-3 py-2">Balance</th><th className="text-center px-3 py-2">Months</th></tr></thead>
                <tbody>{data.defaulters.map((d) => (
                  <tr key={d.studentId} className="border-t border-gray-100">
                    <td className="px-3 py-2 font-medium text-primary">{d.studentName}</td>
                    <td className="px-3 py-2">{d.className} {d.section}</td>
                    <td className="px-3 py-2 text-gray-500">{d.guardianPhone}</td>
                    <td className="px-3 py-2 text-right">Rs {formatFeeAmount(d.expectedUpTo)}</td>
                    <td className="px-3 py-2 text-right text-emerald-600">Rs {formatFeeAmount(d.totalPaid)}</td>
                    <td className="px-3 py-2 text-right font-bold text-red-600">Rs {formatFeeAmount(d.balance)}</td>
                    <td className="px-3 py-2 text-center"><span className="text-xs px-2 py-0.5 bg-red-50 text-red-600 rounded-full">{d.monthsPending}</span></td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          ) : <div className="card p-8 text-center text-emerald-600 font-semibold">No defaulters! All fees are up to date.</div>}
        </>
      )}
    </div>
  );
}
