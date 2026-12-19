export interface Payment {
  id: string;
  receiptNumber: string;
  noticeReference?: string;
  noticeVersion?: number | null;
  externalReceipt?: string | null;
  studentName: string;
  className: string;
  section: string;
  category: string;
  amount: number;
  paidMonth: string | null;
  paymentDate: string;
  paymentMethod: string;
  createdAt: string;
  corrected?: boolean;
}

interface ReceiptGroup extends Payment {
  particulars: string[];
  noticeRefs: string[];
  correctedLines: number;
  lineCount: number;
}

export function groupReceipts(payments: Payment[]): ReceiptGroup[] {
  const groups = new Map<string, ReceiptGroup>();
  for (const payment of payments) {
    const key = payment.receiptNumber === "—" ? payment.id : payment.receiptNumber;
    const particulars = payment.paidMonth ? `${payment.category} (${payment.paidMonth})` : payment.category;
    const notice = payment.noticeReference ? payment.noticeReference + " · v" + (payment.noticeVersion ?? 1) : "";
    const existing = groups.get(key);
    if (existing) {
      if (notice && !existing.noticeRefs.includes(notice)) existing.noticeRefs.push(notice);
      existing.amount += payment.amount;
      existing.lineCount++;
      if (payment.corrected) existing.correctedLines++;
      if (!existing.particulars.includes(particulars)) existing.particulars.push(particulars);
    } else {
      groups.set(key, { ...payment, noticeRefs: notice ? [notice] : [], particulars: [particulars], correctedLines: payment.corrected ? 1 : 0, lineCount: 1 });
    }
  }
  return [...groups.values()];
}
