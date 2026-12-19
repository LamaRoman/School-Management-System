import { Receipt } from "lucide-react";
import { Empty, Section, Stat } from "./profileFields";

interface LedgerMonth { month: string; totalDue: number; totalPaid: number; status: string }
interface FixedFee { categoryName: string; frequency: string; amount: number; paid: number; status: string }
interface Payment { id: string; category: string; amount: number; paidMonth: string | null; paymentDate: string; receiptNumber: string | null; paymentMethod: string | null }
export interface Ledger { monthGrid: LedgerMonth[]; fixedFees: FixedFee[]; recentPayments: Payment[] }

export function StudentFees({ ledger, feeTotalDue, feeTotalPaid, feeBalance }: {
  ledger: Ledger | null;
  feeTotalDue: number;
  feeTotalPaid: number;
  feeBalance: number;
}) {
  return (
    <Section icon={<Receipt size={16} />} title="Fees">
      {ledger ? (
        <div>
          <div className="grid grid-cols-3 gap-3 mb-4">
            <Stat label="Total Due" value={`Rs. ${feeTotalDue.toLocaleString()}`} />
            <Stat label="Total Paid" value={`Rs. ${feeTotalPaid.toLocaleString()}`} tone="ok" />
            <Stat label="Balance" value={`Rs. ${feeBalance.toLocaleString()}`} tone={feeBalance > 0 ? "warn" : "ok"} />
          </div>
          {ledger.recentPayments.length > 0 ? (
            <div className="overflow-x-auto">
              <table className="w-full text-sm" style={{ borderCollapse: "collapse" }}>
                <thead>
                  <tr className="text-left text-xs text-gray-500">
                    <th className="py-2 pr-4 font-medium">Date</th>
                    <th className="py-2 pr-4 font-medium">Category</th>
                    <th className="py-2 pr-4 font-medium">Month</th>
                    <th className="py-2 pr-4 font-medium text-right">Amount</th>
                    <th className="py-2 pr-4 font-medium">Method</th>
                    <th className="py-2 font-medium">Receipt</th>
                  </tr>
                </thead>
                <tbody>
                  {ledger.recentPayments.map((p) => (
                    <tr key={p.id} className="border-t border-gray-100">
                      <td className="py-2 pr-4 text-gray-600">{p.paymentDate}</td>
                      <td className="py-2 pr-4 text-gray-700">{p.category}</td>
                      <td className="py-2 pr-4 text-gray-500">{p.paidMonth || "—"}</td>
                      <td className="py-2 pr-4 text-right font-medium text-gray-700">Rs. {p.amount.toLocaleString()}</td>
                      <td className="py-2 pr-4 text-gray-500">{p.paymentMethod || "—"}</td>
                      <td className="py-2 text-gray-400 text-xs">{p.receiptNumber || "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <Empty>No payments recorded yet.</Empty>
          )}
        </div>
      ) : (
        <Empty>Fee information is not available.</Empty>
      )}
    </Section>
  );
}
