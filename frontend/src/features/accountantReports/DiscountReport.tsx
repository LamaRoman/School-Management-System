import useSWR from "swr";
import type { AcademicYear } from "@/hooks/useReferenceData";

interface DiscountReportData {
  discounts: {
    id: string;
    studentName: string;
    className: string;
    section: string;
    category: string;
    discountType: string;
    discountPercent: number | null;
    overrideAmount: number | null;
    reason: string;
  }[];
  summary: { totalDiscounts: number };
}

export function DiscountReport({ activeYear, onBack }: { activeYear: AcademicYear; onBack: () => void }) {
  const { data, isLoading: loading } = useSWR<DiscountReportData>(
    `/accountant-reports/discounts?academicYearId=${activeYear.id}`
  );

  if (loading) return <div className="card p-8 text-center text-gray-400 animate-pulse">Loading...</div>;

  return (
    <div>
      <button onClick={onBack} className="text-sm text-primary hover:underline mb-4">← Back to Fee Reports</button>
      <h1 className="text-2xl font-display font-bold text-primary mb-4">Fee Discount Report</h1>

      <div className="card p-3 mb-4 text-center"><p className="text-2xl font-bold text-primary">{data?.summary?.totalDiscounts || 0}</p><p className="text-xs text-gray-500">Total Discounts Applied</p></div>

      {data && data.discounts.length > 0 ? (
        <div className="card overflow-hidden">
          <table className="w-full text-xs">
            <thead><tr className="table-header"><th className="text-left px-3 py-2">Student</th><th className="text-left px-3 py-2">Class</th><th className="text-left px-3 py-2">Category</th><th className="text-center px-3 py-2">Type</th><th className="text-center px-3 py-2">Discount</th><th className="text-left px-3 py-2">Reason</th></tr></thead>
            <tbody>{data.discounts.map((d) => (
              <tr key={d.id} className="border-t border-gray-100">
                <td className="px-3 py-2 font-medium text-primary">{d.studentName}</td>
                <td className="px-3 py-2">{d.className} {d.section}</td>
                <td className="px-3 py-2">{d.category}</td>
                <td className="px-3 py-2 text-center"><span className={`text-xs px-2 py-0.5 rounded-full ${d.discountType === "PERCENTAGE" ? "bg-blue-50 text-blue-700" : "bg-emerald-50 text-emerald-700"}`}>{d.discountType}</span></td>
                <td className="px-3 py-2 text-center font-semibold">{d.discountType === "PERCENTAGE" ? `${d.discountPercent}%` : `Rs ${d.overrideAmount}`}</td>
                <td className="px-3 py-2 text-gray-500">{d.reason}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      ) : <div className="card p-8 text-center text-gray-400">No discounts applied.</div>}
    </div>
  );
}
