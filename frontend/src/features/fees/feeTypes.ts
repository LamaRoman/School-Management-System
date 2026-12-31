export interface FeeCategory { id: string; name: string; description?: string }

export interface Grade { id: string; name: string; sections?: { id: string; name: string }[] }

export interface FeeStructure { id: string; feeCategoryId: string; amount: number; frequency: string; examTypeId?: string; feeCategory: { name: string }; examType?: { name: string } }

export interface FeeLedgerLine { categoryId: string; categoryName: string; amount: number; originalAmount?: number; paid: number }

interface MonthEntry {
  month: string; monthIndex: number; totalDue: number; totalPaid: number; status: string;
  categories: FeeLedgerLine[];
}

export interface StudentCredit { balance:string; history:{id:string;kind:string;amount:string;reason:string;refundMethod?:string|null;reversesRefundId?:string|null;journal:{fiscalRef?:string|null;postingDate:string;createdAt:string;feeReceiptNumber?:string|null;createdBy:{email:string}}}[] }

export interface LedgerData {
  studentCredit?: StudentCredit;
  feeStartMonth: string;
  student: { id: string; name: string; rollNo?: number; className: string; section: string };
  monthGrid: MonthEntry[]; fixedFees: (FeeLedgerLine & { dueMonth?: string; frequency?: string })[]; recentPayments: { paymentDate: string; category: string; paidMonth?: string; amount: number; receiptNumber?: string; noticeReference?: string; externalReceipt?: string }[];
  scholarshipCategories?: FeeCategory[];
  unappliedScholarships?: FeeCategory[];
}
