import { Prisma } from "@prisma/client";
import { atMonth, rowsAtMonth, type ScholarshipRate } from "./feeTimeline.service";

export const nepaliMonths = [
  "Baisakh", "Jestha", "Ashadh", "Shrawan", "Bhadra", "Ashwin",
  "Kartik", "Mangsir", "Poush", "Magh", "Falgun", "Chaitra",
];

// ─── Helpers ─────────────────────────────────────────────────────────────────

/** Use integer paisa for fee calculations and convert to rupees at the API boundary. */
export function feeMinorUnits(amount: number | Prisma.Decimal): number {
  return new Prisma.Decimal(amount).times(100).toDecimalPlaces(0, Prisma.Decimal.ROUND_HALF_UP).toNumber();
}

export function feeRupees(paisa: number): number {
  return paisa / 100;
}

export function sumFeeAmounts<T>(items: readonly T[], amount: (item: T) => number): number {
  return feeRupees(items.reduce((total, item) => total + feeMinorUnits(amount(item)), 0));
}

export function applyDiscount(
  amount: number,
  override?: { discountType: string; overrideAmount: number; discountPercent: number | null } | null,
): number {
  const base = feeMinorUnits(amount);
  if (override?.discountType === "PERCENTAGE" && override.discountPercent !== null) {
    const discounted = new Prisma.Decimal(base).times(new Prisma.Decimal(100).minus(override.discountPercent)).div(100);
    return feeRupees(discounted.toDecimalPlaces(0, Prisma.Decimal.ROUND_HALF_UP).toNumber());
  }
  if (override?.discountType === "FLAT") return feeRupees(feeMinorUnits(override.overrideAmount));
  return feeRupees(base);
}

/** A grade fee takes precedence over a saved assignment of the same category. */
export function individualFeesOutsideGrade<T extends { feeCategoryId: string }>(
  structures: readonly { feeCategoryId: string }[], assignments: readonly T[],
): T[] {
  const gradeCategories = new Set(structures.map(fee => fee.feeCategoryId));
  return assignments.filter(fee => !gradeCategories.has(fee.feeCategoryId));
}

/** Builds the earliest-exam-month map for a given grade's exam routines. */
export function buildExamMonthMap(examRoutines: { examTypeId: string; examDate: string }[]): Record<string, number> {
  const map: Record<string, number> = {};
  for (const r of examRoutines) {
    const parts = r.examDate.split("/");
    if (parts.length >= 2) {
      const m = parseInt(parts[1], 10);
      if (m >= 1 && m <= 12 && (!map[r.examTypeId] || m < map[r.examTypeId])) map[r.examTypeId] = m;
    }
  }
  return map;
}

interface Fee {
  amount: number;
  frequency: string;
  feeCategoryId: string;
  examTypeId?: string | null;
  monthChanges?: Prisma.JsonValue;
  feeCategory?: { name: string; stockLabel?: string | null };
  examType?: { name: string; displayOrder?: number } | null;
}

export interface FeeObligation {
  feeCategoryId: string;
  paidMonth: string | null;
  amount: number;
}

type ResolvedFee = FeeObligation & {
  dueMonth: number;
  originalAmount: number;
  frequency: string;
  category?: string;
  examName?: string;
  stockHistory?: Fee;
};

/** Stock returns reduce the current charge, without changing earlier fee periods. */
export function obligationAmountAtMonth(fee: FeeObligation & { stockHistory?: Fee }, month: number): number {
  return fee.stockHistory ? feeRupees(feeMinorUnits(atMonth(fee.stockHistory, month)?.amount ?? 0)) : fee.amount;
}

// Fetch only this academic year's setting, including in batched roster queries.
export function feeStartSelection(academicYearId: string) {
  return { where: { academicYearId }, select: { month: true } } as const;
}

export function startMonthFor(student: { feeStarts: { month: number }[] }) {
  return student.feeStarts[0]?.month ?? 1;
}

export function feeObligations(
  structures: Fee[], assignments: Fee[],
  overrides: (ScholarshipRate & { feeCategoryId: string; monthChanges?: Prisma.JsonValue })[],
  examMonths: Record<string, number>,
  startMonth: number,
): ResolvedFee[] {
  const obligations: ResolvedFee[] = [];
  const billedFixed = new Set<string>();
  for (const [index, paidMonth] of nepaliMonths.entries()) {
    const month = index + 1;
    // Skip before resolving rates or consuming a one-time fee. A later assignment
    // still begins in its own effective month, and earlier exams never carry over.
    if (month < startMonth) continue;
    const gradeFees = rowsAtMonth(structures, month);
    const studentFees = individualFeesOutsideGrade(gradeFees, rowsAtMonth(assignments, month));
    const discounts = new Map(rowsAtMonth(overrides, month).map(row => [row.feeCategoryId, row]));
    const fees = [...gradeFees, ...studentFees].sort((a, b) =>
      (a.examType?.displayOrder ?? 0) - (b.examType?.displayOrder ?? 0));
    for (const fee of fees) {
      const { feeCategoryId, frequency, examTypeId } = fee;
      const fixed = frequency === "ANNUAL" || frequency === "ONE_TIME" || frequency === "STOCK";
      if (fixed && billedFixed.has(feeCategoryId)) continue;
      if (frequency === "PER_EXAM" && (!examTypeId || examMonths[examTypeId] !== month)) continue;
      if (fixed) billedFixed.add(feeCategoryId);
      const stockHistory = frequency === "STOCK" ? assignments.find(row => row.feeCategoryId === feeCategoryId) : undefined;
      obligations.push({
        feeCategoryId, paidMonth: fixed ? null : paidMonth, dueMonth: month, frequency,
        originalAmount: feeRupees(feeMinorUnits(stockHistory?.amount ?? fee.amount)),
        amount: stockHistory ? feeRupees(feeMinorUnits(stockHistory.amount)) : applyDiscount(fee.amount, discounts.get(feeCategoryId)),
        ...(stockHistory ? { stockHistory } : {}),
        category: fee.feeCategory?.stockLabel ?? fee.feeCategory?.name, examName: fee.examType?.name,
      });
    }
  }
  return obligations;
}

export function feeAllocationKey(feeCategoryId: string, paidMonth: string | null) {
  return JSON.stringify([feeCategoryId, paidMonth || null]);
}

/** Consume each category/month payment once, in the order fees are presented. */
export function createFeePaymentAllocator(payments: FeeObligation[]) {
  const paidByAllocation = new Map<string, number>();
  for (const payment of payments) {
    const key = feeAllocationKey(payment.feeCategoryId, payment.paidMonth);
    paidByAllocation.set(key, (paidByAllocation.get(key) ?? 0) + feeMinorUnits(payment.amount));
  }
  return (feeCategoryId: string, paidMonth: string | null, amount: number) => {
    const key = feeAllocationKey(feeCategoryId, paidMonth);
    const available = paidByAllocation.get(key) ?? 0;
    const applied = Math.min(available, feeMinorUnits(amount));
    paidByAllocation.set(key, Math.max(0, available - applied));
    return feeRupees(applied);
  };
}

export function summarizeObligations(obligations: (FeeObligation & { dueMonth?: number; stockHistory?: Fee })[], payments: FeeObligation[], monthIndex: number) {
  const allocate = createFeePaymentAllocator(payments);

  let expected = 0;
  let balance = 0;
  let monthlyArrears = 0;
  const pending = new Set<string>();
  for (const obligation of obligations) {
    const index = obligation.dueMonth !== undefined ? obligation.dueMonth - 1 : obligation.paidMonth ? nepaliMonths.indexOf(obligation.paidMonth) : -1;
    if (index > monthIndex) continue;
    const periodAmount = obligationAmountAtMonth(obligation, monthIndex + 1);
    const applied = allocate(obligation.feeCategoryId, obligation.paidMonth, periodAmount);
    const amount = feeMinorUnits(periodAmount);
    const remaining = amount - feeMinorUnits(applied);
    expected += amount;
    balance += remaining;
    if (obligation.paidMonth && remaining > 0) {
      pending.add(obligation.paidMonth);
      if (index < monthIndex) monthlyArrears += remaining;
    }
  }

  return {
    expected: feeRupees(expected),
    paid: feeRupees(expected - balance),
    balance: feeRupees(balance),
    monthlyArrears: feeRupees(monthlyArrears),
    pending,
  };
}

export function groupByKey<T>(items: T[], keyFor: (item: T) => string): Map<string, T[]> {
  const grouped = new Map<string, T[]>();
  for (const item of items) {
    const key = keyFor(item);
    const group = grouped.get(key);
    if (group) group.push(item);
    else grouped.set(key, [item]);
  }
  return grouped;
}
