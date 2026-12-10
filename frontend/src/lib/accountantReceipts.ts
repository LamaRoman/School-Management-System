export interface Payment {
  id: string;
  receiptNumber: string;
  studentName: string;
  className: string;
  section: string;
  category: string;
  amount: number;
  paidMonth: string | null;
  paymentDate: string;
  paymentMethod: string;
  createdAt: string;
}

interface ReceiptGroup extends Payment {
  particulars: string[];
}

export function groupReceipts(payments: Payment[]): ReceiptGroup[] {
  const groups = new Map<string, ReceiptGroup>();
  for (const payment of payments) {
    const key = payment.receiptNumber === "—" ? payment.id : payment.receiptNumber;
    const particulars = payment.paidMonth ? `${payment.category} (${payment.paidMonth})` : payment.category;
    const existing = groups.get(key);
    if (existing) {
      existing.amount += payment.amount;
      if (!existing.particulars.includes(particulars)) existing.particulars.push(particulars);
    } else {
      groups.set(key, { ...payment, particulars: [particulars] });
    }
  }
  return [...groups.values()];
}
