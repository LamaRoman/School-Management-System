import { formatMoney, type VoucherKind } from "../presentation";
import type { ReceiptParties } from "../FeeReceiptParties";

export interface Journal {
  id: string;
  number: number;
  fiscalRef?: string | null;
  kind: VoucherKind;
  postingDate: string;
  feeReceiptNumber: string | null;
  feeTiming?: "ADVANCE" | "MIXED" | "REGULAR" | null;
  receiptParties?: ReceiptParties | null;
  narration: string;
  createdBy: { email: string };
  lines: { ledger: { id: string; code: string; name: string }; debit: string; credit: string }[];
}

export function JournalLines({ lines }: { lines: Journal["lines"] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="text-left text-xs text-slate-600">
          <tr><th scope="col" className="py-2">Ledger</th><th scope="col" className="px-2 text-right">Debit</th><th scope="col" className="pl-2 text-right">Credit</th></tr>
        </thead>
        <tbody className="divide-y divide-slate-100 border-y border-slate-100">
          {lines.map((line, index) => (
            <tr key={index}>
              <td className="py-2 pr-3 font-medium text-primary">{line.ledger.name}</td>
              <td className="whitespace-nowrap px-2 text-right tabular-nums">{formatMoney(line.debit)}</td>
              <td className="whitespace-nowrap pl-2 text-right tabular-nums">{formatMoney(line.credit)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
