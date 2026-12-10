export const nepaliMonths = [
  "Baisakh", "Jestha", "Ashadh", "Shrawan", "Bhadra", "Ashwin",
  "Kartik", "Mangsir", "Poush", "Magh", "Falgun", "Chaitra",
];

// ─── Helpers ─────────────────────────────────────────────────────────────────

export function applyDiscount(
  amount: number,
  override?: { discountType: string; overrideAmount: number; discountPercent: number | null } | null,
): number {
  if (!override) return amount;
  if (override.discountType === "PERCENTAGE" && override.discountPercent !== null) {
    return amount * (1 - override.discountPercent / 100);
  }
  if (override.discountType === "FLAT") return override.overrideAmount;
  return amount;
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

interface Obligation {
  feeCategoryId: string;
  paidMonth: string | null;
  amount: number;
}

export function feeObligations(
  structures: Fee[], assignments: Fee[], overrides: ReadonlyMap<string, Discount>, examMonths: Record<string, number>,
): Obligation[] {
  const obligations: Obligation[] = [];
  function addFee(fee: Fee, amount: number) {
    const { feeCategoryId, frequency, examTypeId } = fee;
    const rounded = Math.round(amount);
    if (frequency === "MONTHLY") {
      for (const paidMonth of nepaliMonths) obligations.push({ feeCategoryId, paidMonth, amount: rounded });
    } else if (frequency === "PER_EXAM") {
      const month = examTypeId ? nepaliMonths[examMonths[examTypeId] - 1] : undefined;
      if (month) obligations.push({ feeCategoryId, paidMonth: month, amount: rounded });
    } else if (frequency === "ANNUAL" || frequency === "ONE_TIME") {
      obligations.push({ feeCategoryId, paidMonth: null, amount: rounded });
    }
  }

  for (const fee of structures) addFee(fee, applyDiscount(fee.amount, overrides.get(fee.feeCategoryId)));
  for (const fee of assignments) addFee(fee, applyDiscount(fee.amount, overrides.get(fee.feeCategoryId)));
  return obligations;
}

/** Consume each category/month payment once, in the order fees are presented. */
export function createFeePaymentAllocator(payments: Obligation[]) {
  const paymentKey = (feeCategoryId: string, paidMonth: string | null) => JSON.stringify([feeCategoryId, paidMonth || null]);
  const paidByAllocation = new Map<string, number>();
  for (const payment of payments) {
    const key = paymentKey(payment.feeCategoryId, payment.paidMonth);
    paidByAllocation.set(key, (paidByAllocation.get(key) ?? 0) + payment.amount);
  }
  return (feeCategoryId: string, paidMonth: string | null, amount: number) => {
    const key = paymentKey(feeCategoryId, paidMonth);
    const available = paidByAllocation.get(key) ?? 0;
    const applied = Math.min(Math.round(available), amount);
    paidByAllocation.set(key, Math.max(0, available - applied));
    return applied;
  };
}

export function summarizeObligations(obligations: Obligation[], payments: Obligation[], monthIndex: number) {
  const allocate = createFeePaymentAllocator(payments);

  let expected = 0;
  let balance = 0;
  let monthlyArrears = 0;
  const pending = new Set<string>();
  for (const obligation of obligations) {
    const index = obligation.paidMonth ? nepaliMonths.indexOf(obligation.paidMonth) : -1;
    if (index > monthIndex) continue;
    const applied = allocate(obligation.feeCategoryId, obligation.paidMonth, obligation.amount);
    const remaining = obligation.amount - applied;
    expected += obligation.amount;
    balance += remaining;
    if (obligation.paidMonth && remaining > 0) {
      pending.add(obligation.paidMonth);
      if (index < monthIndex) monthlyArrears += remaining;
    }
  }

  return { expected, paid: expected - balance, balance, monthlyArrears, pending };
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
