import { Prisma } from "@prisma/client";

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
}

type Discount = NonNullable<Parameters<typeof applyDiscount>[1]>;

export interface FeeObligation {
  feeCategoryId: string;
  paidMonth: string | null;
  amount: number;
}

export function feeObligations(
  structures: Fee[], assignments: Fee[], overrides: ReadonlyMap<string, Discount>, examMonths: Record<string, number>,
): FeeObligation[] {
  const obligations: FeeObligation[] = [];
  function addFee(fee: Fee, amount: number) {
    const { feeCategoryId, frequency, examTypeId } = fee;
    if (frequency === "MONTHLY") {
      for (const paidMonth of nepaliMonths) obligations.push({ feeCategoryId, paidMonth, amount });
    } else if (frequency === "PER_EXAM") {
      const month = examTypeId ? nepaliMonths[examMonths[examTypeId] - 1] : undefined;
      if (month) obligations.push({ feeCategoryId, paidMonth: month, amount });
    } else if (frequency === "ANNUAL" || frequency === "ONE_TIME") {
      obligations.push({ feeCategoryId, paidMonth: null, amount });
    }
  }

  for (const fee of [...structures, ...individualFeesOutsideGrade(structures, assignments)]) {
    addFee(fee, applyDiscount(fee.amount, overrides.get(fee.feeCategoryId)));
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

export function summarizeObligations(obligations: FeeObligation[], payments: FeeObligation[], monthIndex: number) {
  const allocate = createFeePaymentAllocator(payments);

  let expected = 0;
  let balance = 0;
  let monthlyArrears = 0;
  const pending = new Set<string>();
  for (const obligation of obligations) {
    const index = obligation.paidMonth ? nepaliMonths.indexOf(obligation.paidMonth) : -1;
    if (index > monthIndex) continue;
    const applied = allocate(obligation.feeCategoryId, obligation.paidMonth, obligation.amount);
    const amount = feeMinorUnits(obligation.amount);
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
