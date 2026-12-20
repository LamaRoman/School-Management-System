import { useState, useEffect, useRef } from "react";
import useSWR from "swr";
import type { AcademicYear } from "@/hooks/useReferenceData";
import { formatFeeAmount } from "@/lib/feeAmounts";
import { Search } from "lucide-react";

interface PaymentHistoryData {
  payments: {
    id: string;
    paymentDate: string;
    receiptNumber: string;
    studentName: string;
    className: string;
    section: string;
    category: string;
    paidMonth: string | null;
    paymentMethod: string;
    amount: number;
  }[];
  total: number;
  pages: number;
}

export function PaymentHistory({ activeYear, onBack }: { activeYear: AcademicYear; onBack: () => void }) {
  const [search, setSearch] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [query, setQuery] = useState({ search: "", dateFrom: "", dateTo: "", page: 1 });
  const pendingSearch = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const { page } = query;
  const params = new URLSearchParams({ academicYearId: activeYear.id, page: String(page) });
  if (query.search) params.set("search", query.search);
  if (query.dateFrom) params.set("dateFrom", query.dateFrom);
  if (query.dateTo) params.set("dateTo", query.dateTo);
  const { data, isValidating: loading, mutate } = useSWR<PaymentHistoryData>(
    `/accountant-reports/payment-history?${params}`
  );
  const payments = data?.payments ?? [];
  const total = data?.total ?? 0;
  const pages = data?.pages || 1;

  useEffect(() => () => clearTimeout(pendingSearch.current), []);

  const handleSearchChange = (value: string) => {
    setSearch(value);
    clearTimeout(pendingSearch.current);
    pendingSearch.current = setTimeout(() => {
      setQuery({ search: value, dateFrom, dateTo, page: 1 });
    }, value ? 400 : 0);
  };

  const handleDateSearch = () => {
    clearTimeout(pendingSearch.current);
    if (page === 1 && query.search === search && query.dateFrom === dateFrom && query.dateTo === dateTo) {
      void mutate();
      return;
    }
    setQuery({ search, dateFrom, dateTo, page: 1 });
  };

  const setPage = (page: number) => setQuery((current) => ({ ...current, page }));

  return (
    <div>
      <button onClick={onBack} className="text-sm text-primary hover:underline mb-4">← Back to Fee Reports</button>
      <h1 className="text-2xl font-display font-bold text-primary mb-4">Payment History</h1>

      <div className="card p-4 mb-4">
        <div className="mb-3">
          <div className="relative">
            <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
            <input className="input pl-9 text-base" value={search} onChange={(e) => handleSearchChange(e.target.value)} placeholder="Type student name or receipt number..." autoFocus />
          </div>
        </div>
        <div className="flex gap-3 items-end">
          <div className="flex-1"><label className="label text-xs">From (BS) — optional</label><input className="input text-sm" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} placeholder="2082/01/01" /></div>
          <div className="flex-1"><label className="label text-xs">To (BS) — optional</label><input className="input text-sm" value={dateTo} onChange={(e) => setDateTo(e.target.value)} placeholder="2082/12/30" /></div>
          <button onClick={handleDateSearch} className="btn-primary text-xs">Filter by date</button>
        </div>
      </div>

      <p className="text-sm text-gray-500 mb-2">{total} payment{total !== 1 ? "s" : ""} found</p>

      {loading ? <div className="card p-8 text-center text-gray-400 animate-pulse">Searching...</div> : (
        <div className="card overflow-hidden">
          <table className="w-full text-xs">
            <thead><tr className="table-header"><th className="text-left px-3 py-2">Date</th><th className="text-left px-3 py-2">Receipt</th><th className="text-left px-3 py-2">Student</th><th className="text-left px-3 py-2">Class</th><th className="text-left px-3 py-2">Category</th><th className="text-left px-3 py-2">Month</th><th className="text-left px-3 py-2">Method</th><th className="text-right px-3 py-2">Amount</th></tr></thead>
            <tbody>{payments.map((p) => (
              <tr key={p.id} className="border-t border-gray-100 hover:bg-surface">
                <td className="px-3 py-2">{p.paymentDate}</td>
                <td className="px-3 py-2 text-gray-500">{p.receiptNumber}</td>
                <td className="px-3 py-2 font-medium text-primary">{p.studentName}</td>
                <td className="px-3 py-2">{p.className} {p.section}</td>
                <td className="px-3 py-2">{p.category}</td>
                <td className="px-3 py-2 text-gray-500">{p.paidMonth || "—"}</td>
                <td className="px-3 py-2"><span className="text-xs px-1.5 py-0.5 bg-gray-100 rounded">{p.paymentMethod}</span></td>
                <td className="px-3 py-2 text-right font-semibold">Rs {formatFeeAmount(p.amount)}</td>
              </tr>
            ))}</tbody>
          </table>
          {payments.length === 0 && <div className="p-6 text-center text-gray-400">No payments found.</div>}
        </div>
      )}

      {pages > 1 && (
        <div className="flex items-center justify-center gap-2 mt-4">
          <button onClick={() => setPage(Math.max(1, page - 1))} disabled={page <= 1} className="btn-ghost text-xs">Previous</button>
          <span className="text-sm text-gray-500">Page {page} of {pages}</span>
          <button onClick={() => setPage(Math.min(pages, page + 1))} disabled={page >= pages} className="btn-ghost text-xs">Next</button>
        </div>
      )}
    </div>
  );
}
