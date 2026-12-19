export interface FeeCategory { id: string; name: string; description?: string }

export interface Grade { id: string; name: string; sections?: { id: string; name: string }[] }

export interface FeeStructure { id: string; feeCategoryId: string; amount: number; frequency: string; examTypeId?: string; feeCategory: { name: string }; examType?: { name: string } }

export interface FeeLedgerLine { categoryId: string; categoryName: string; amount: number; originalAmount?: number; paid: number }

interface MonthEntry {
  month: string; monthIndex: number; totalDue: number; totalPaid: number; status: string;
  categories: FeeLedgerLine[];
}

export interface LedgerData {
  feeStartMonth: string;
  student: { id: string; name: string; rollNo?: number; className: string; section: string };
  monthGrid: MonthEntry[]; fixedFees: (FeeLedgerLine & { dueMonth?: string })[]; recentPayments: { paymentDate: string; category: string; paidMonth?: string; amount: number; receiptNumber?: string; noticeReference?: string; externalReceipt?: string }[];
  scholarshipCategories?: FeeCategory[];
  unappliedScholarships?: FeeCategory[];
}
