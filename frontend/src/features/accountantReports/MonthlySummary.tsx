import useSWR from "swr";
import type { AcademicYear } from "@/hooks/useReferenceData";
import { formatFeeAmount } from "@/lib/feeAmounts";
import { Printer } from "lucide-react";

interface MonthlyFeeTotals {
  expected: number;
  collected: number;
  receiptCount: number;
}

interface MonthlySummaryData {
  months: (MonthlyFeeTotals & { month: string })[];
  fixedFees: MonthlyFeeTotals;
  byCategory: { name: string; amount: number }[];
  totalCollected: number;
  totalExpected: number;
  studentCount: number;
}

export function MonthlySummary({ activeYear, onBack }: { activeYear: AcademicYear & { yearNp?: string }; onBack: () => void }) {
  const { data, isLoading: loading } = useSWR<MonthlySummaryData>(
    `/accountant-reports/monthly-summary?academicYearId=${activeYear.id}`
  );

  const fixedFees = data?.fixedFees;
  const feeRows = [
    ...(data?.months ?? []),
    ...(fixedFees && (fixedFees.expected > 0 || fixedFees.collected > 0) ? [{ ...fixedFees, month: "Annual / One-time Fees" }] : []),
  ];

  const handlePrint = () => {
    if (!data) return;
    const win = window.open("", "_blank");
    if (!win) return;
    const totalExpectedYear = data.totalExpected || 0;
    win.document.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>Monthly Summary</title>
    <style>body{font-family:-apple-system,sans-serif;font-size:12px;max-width:700px;margin:0 auto;padding:20px}
    h1{font-size:16px;text-align:center;margin-bottom:4px} h2{font-size:13px;text-align:center;color:#555;margin-bottom:16px}
    table{width:100%;border-collapse:collapse;margin-bottom:16px} th,td{border:1px solid #ddd;padding:5px 8px;font-size:11px}
    th{background:#f5f5f5;font-weight:600;text-align:left} .text-right{text-align:right} .bold{font-weight:700}
    .summary{display:flex;gap:24px;margin-bottom:16px} .summary div{text-align:center}
    @page{size:A4;margin:15mm}</style></head><body>
    <h1>Monthly Financial Summary</h1>
    <h2>Academic Year ${activeYear.yearNp || ""} · ${data.studentCount || 0} Active Students</h2>
    <table><thead><tr><th>Month</th><th class="text-right">Expected</th><th class="text-right">Collected</th><th class="text-right">Receipts</th><th class="text-right">Collection %</th></tr></thead>
    <tbody>${feeRows.map((m) => {
      const expected = m.expected || 0;
      const pct = expected > 0 ? Math.round((m.collected / expected) * 100) : 0;
      return `<tr><td>${m.month}</td><td class="text-right">Rs ${formatFeeAmount(expected)}</td><td class="text-right">${m.collected > 0 ? `Rs ${formatFeeAmount(m.collected)}` : "—"}</td><td class="text-right">${m.receiptCount || "—"}</td><td class="text-right">${m.collected > 0 ? `${pct}%` : "—"}</td></tr>`;
    }).join("") || ""}</tbody>
    <tfoot><tr class="bold"><td>Total</td><td class="text-right">Rs ${formatFeeAmount(totalExpectedYear)}</td><td class="text-right">Rs ${formatFeeAmount(data.totalCollected ?? 0)}</td><td></td><td class="text-right">${totalExpectedYear > 0 ? Math.round(((data.totalCollected || 0) / totalExpectedYear) * 100) : 0}%</td></tr></tfoot></table>
    ${data.byCategory?.length > 0 ? `<h3 style="font-size:13px;margin-bottom:8px">Collection by Category</h3><table><tbody>${data.byCategory.map((c) => `<tr><td>${c.name}</td><td class="text-right bold">Rs ${formatFeeAmount(c.amount)}</td></tr>`).join("")}</tbody></table>` : ""}
    </body></html>`);
    win.document.close();
    win.onload = () => win.print();
  };

  if (loading) return <div className="card p-8 text-center text-gray-400 animate-pulse">Loading...</div>;

  return (
    <div>
      <div className="flex items-center justify-between mb-4">
        <button onClick={onBack} className="text-sm text-primary hover:underline">← Back to Fee Reports</button>
        {data && <button onClick={handlePrint} className="btn-outline text-xs"><Printer size={14} /> Print Report</button>}
      </div>
      <h1 className="text-2xl font-display font-bold text-primary mb-4">Monthly Financial Summary</h1>

      <div className="flex gap-4 mb-4">
        <div className="card p-3 flex-1 text-center"><p className="text-2xl font-bold text-emerald-600">Rs {formatFeeAmount(data?.totalCollected ?? 0)}</p><p className="text-xs text-gray-500">Total Collected</p></div>
        <div className="card p-3 flex-1 text-center"><p className="text-2xl font-bold text-primary">Rs {formatFeeAmount(data?.totalExpected ?? 0)}</p><p className="text-xs text-gray-500">Annual Expected</p></div>
        <div className="card p-3 flex-1 text-center"><p className="text-2xl font-bold text-blue-600">{data?.studentCount || 0}</p><p className="text-xs text-gray-500">Active Students</p></div>
      </div>

      {data?.months && (
        <div className="card overflow-hidden mb-4">
          <table className="w-full text-sm">
            <thead><tr className="table-header"><th className="text-left px-4 py-2">Month</th><th className="text-right px-4 py-2">Expected</th><th className="text-right px-4 py-2">Collected</th><th className="text-right px-4 py-2">Receipts</th><th className="text-right px-4 py-2">%</th></tr></thead>
            <tbody>{feeRows.map((m) => {
              const expected = m.expected || 0;
              const pct = expected > 0 ? Math.round((m.collected / expected) * 100) : 0;
              return (
                <tr key={m.month} className="border-t border-gray-100">
                  <td className="px-4 py-2 font-medium">{m.month}</td>
                  <td className="px-4 py-2 text-right text-gray-500">Rs {formatFeeAmount(expected)}</td>
                  <td className="px-4 py-2 text-right font-semibold text-emerald-600">{m.collected > 0 ? `Rs ${formatFeeAmount(m.collected)}` : "—"}</td>
                  <td className="px-4 py-2 text-right text-gray-500">{m.receiptCount || "—"}</td>
                  <td className="px-4 py-2 text-right">
                    {m.collected > 0 ? (
                      <span className={`text-xs font-bold ${pct >= 80 ? "text-emerald-600" : pct >= 50 ? "text-amber-600" : "text-red-600"}`}>{pct}%</span>
                    ) : "—"}
                  </td>
                </tr>
              );
            })}</tbody>
          </table>
        </div>
      )}

      {data && data.byCategory.length > 0 && (
        <div className="card p-4">
          <h3 className="text-sm font-semibold text-primary mb-2">Collection by Category</h3>
          {data.byCategory.map((c) => (
            <div key={c.name} className="flex justify-between py-1 border-b border-gray-100 text-sm">
              <span className="text-gray-600">{c.name}</span><span className="font-semibold">Rs {formatFeeAmount(c.amount)}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
