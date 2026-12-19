import type { Prisma } from "@prisma/client";

type TimelineRow = { monthChanges?: Prisma.JsonValue };
type Change<T> = { month: number; value: T | null };

export type FeeRate = {
  amount: number;
  frequency: string;
};

export type ScholarshipRate = {
  discountType: string;
  discountPercent: number | null;
  overrideAmount: number;
  reason?: string | null;
};

export function feeRate({ amount, frequency }: FeeRate): FeeRate {
  return { amount, frequency };
}

export function scholarshipRate({ discountType, discountPercent, overrideAmount, reason }: ScholarshipRate): ScholarshipRate {
  return { discountType, discountPercent, overrideAmount, reason: reason ?? null };
}

function changes<T>(row: TimelineRow | null) {
  return row?.monthChanges as unknown as Change<T>[] | null | undefined;
}

export function atMonth<T extends TimelineRow>(row: T, month: number): T | null {
  const history = changes<Partial<T>>(row);
  if (!history) return row;
  for (let index = history.length - 1; index >= 0; index--) {
    const { month: start, value } = history[index];
    if (start <= month) return value ? { ...row, ...value } : null;
  }
  return null;
}

export function rowsAtMonth<T extends TimelineRow>(rows: T[], month: number): T[] {
  return rows.flatMap(row => {
    const effective = atMonth(row, month);
    return effective ? [effective] : [];
  });
}

export function saveMonthChange<T extends Prisma.InputJsonObject>(
  row: TimelineRow | null, month: number, previous: T | null, value: T | null,
): Prisma.InputJsonArray {
  const history = changes<T>(row);
  // Unversioned rows supplied the same rate throughout the year before this change.
  const entries = history ?? (previous ? [{ month: 1, value: previous }] : []);
  return [...entries.filter(entry => entry.month !== month), { month, value }]
    .sort((a, b) => a.month - b.month);
}
