import useSWR from "swr";
import type { AcademicYear } from "@/hooks/useReferenceData";

interface EnrollmentTotals {
  total: number;
  male: number;
  female: number;
  other: number;
}

interface StudentCountData {
  grades: (EnrollmentTotals & { gradeName: string })[];
  grand: EnrollmentTotals;
}

export function StudentCount({ activeYear, onBack }: { activeYear: AcademicYear; onBack: () => void }) {
  const { data, isLoading: loading, error, mutate } = useSWR<StudentCountData>(
    `/accountant-reports/student-count?academicYearId=${activeYear.id}`
  );

  if (loading) return <div className="card p-8 text-center text-gray-400 animate-pulse">Loading...</div>;

  if (error || !data) return <div className="space-y-4"><button onClick={onBack} className="btn-outline text-sm">← Back to Students</button><p role="alert" className="card p-4 text-sm text-red-700">Student counts unavailable. <button type="button" className="underline" onClick={() => void mutate()}>Retry</button></p></div>;

  return (
    <div>
      <button onClick={onBack} className="text-sm text-primary hover:underline mb-4">← Back to Students</button>
      <h1 className="text-2xl font-display font-bold text-primary mb-4">Student Count Report</h1>

      <div className="flex gap-4 mb-4">
        <div className="card p-3 flex-1 text-center"><p className="text-2xl font-bold text-primary">{data?.grand?.total || 0}</p><p className="text-xs text-gray-500">Total Students</p></div>
        <div className="card p-3 flex-1 text-center"><p className="text-2xl font-bold text-blue-600">{data?.grand?.male || 0}</p><p className="text-xs text-gray-500">Male</p></div>
        <div className="card p-3 flex-1 text-center"><p className="text-2xl font-bold text-pink-600">{data?.grand?.female || 0}</p><p className="text-xs text-gray-500">Female</p></div>
      </div>

      {data?.grades && (
        <div className="card overflow-hidden">
          <table className="w-full text-sm">
            <thead><tr className="table-header"><th className="text-left px-4 py-2">Grade</th><th className="text-right px-4 py-2">Male</th><th className="text-right px-4 py-2">Female</th><th className="text-right px-4 py-2">Other</th><th className="text-right px-4 py-2 font-bold">Total</th></tr></thead>
            <tbody>{data.grades.map((g) => (
              <tr key={g.gradeName} className="border-t border-gray-100 hover:bg-[#e4f2ee]">
                <td className="px-4 py-2 font-medium text-primary">{g.gradeName}</td>
                <td className="px-4 py-2 text-right">{g.male}</td>
                <td className="px-4 py-2 text-right">{g.female}</td>
                <td className="px-4 py-2 text-right">{g.other}</td>
                <td className="px-4 py-2 text-right font-bold">{g.total}</td>
              </tr>
            ))}</tbody>
            <tfoot><tr className="border-t-2 border-primary"><td className="px-4 py-2 font-bold text-primary">Grand Total</td><td className="px-4 py-2 text-right font-bold">{data.grand.male}</td><td className="px-4 py-2 text-right font-bold">{data.grand.female}</td><td className="px-4 py-2 text-right font-bold">{data.grand.other}</td><td className="px-4 py-2 text-right font-bold text-primary">{data.grand.total}</td></tr></tfoot>
          </table>
        </div>
      )}
    </div>
  );
}
