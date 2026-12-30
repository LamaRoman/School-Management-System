import type { SchoolSubscription, SubscriptionPlan } from '@prisma/client';

export const PLAN_FEATURES = {
  BASIC: ['CORE', 'OBSERVATIONS', 'BASIC_FEES'],
  STANDARD: ['CORE', 'OBSERVATIONS', 'BASIC_FEES', 'EXAM_SEATING', 'CERTIFICATES', 'ACCOUNTANT', 'ADVANCED_FEES', 'ANALYTICS', 'PARENT_PORTAL'],
  PRO: ['CORE', 'OBSERVATIONS', 'BASIC_FEES', 'EXAM_SEATING', 'CERTIFICATES', 'ACCOUNTANT', 'ADVANCED_FEES', 'ANALYTICS', 'PARENT_PORTAL', 'ACCOUNTING', 'INVENTORY', 'WEBSITE'],
} as const;
export type Feature = typeof PLAN_FEATURES.PRO[number];
export const DAY_MS = 86_400_000;
const ranks: Record<SubscriptionPlan, number> = { BASIC: 0, STANDARD: 1, PRO: 2 };
export function higherPlan(a: SubscriptionPlan, b: SubscriptionPlan | null | undefined): SubscriptionPlan { return b && ranks[b] > ranks[a] ? b : a; }
export function planRank(plan: SubscriptionPlan) { return ranks[plan]; }
export type EntitlementStatus = 'LEGACY' | 'ACTIVE' | 'TRIAL' | 'GRACE' | 'EXPIRED' | 'UNASSIGNED';
export interface Entitlements {
  plan: SubscriptionPlan | 'LEGACY' | null;
  status: EntitlementStatus;
  readOnly: boolean;
  features: Feature[];
  readableFeatures: Feature[];
  paidPlan: SubscriptionPlan | null;
  periodStart: Date | null; periodEnd: Date | null; graceEnd: Date | null;
  trialPlan: SubscriptionPlan | null; trialStart: Date | null; trialEnd: Date | null;
  nextPlan: SubscriptionPlan | null; nextPeriodStart: Date | null; nextPeriodEnd: Date | null;
  galleryQuotaMb: number; galleryImageMaxMb: number;
  staffAttendanceAddon: boolean; staffAttendanceSeats: number;
}
export type SubscriptionDefaults = { galleryQuotaMb: number; galleryImageMaxMb: number };
const defaults: SubscriptionDefaults = { galleryQuotaMb: 500, galleryImageMaxMb: 2 };
export function getEntitlements(row: SchoolSubscription | null, now = new Date(), config = defaults): Entitlements {
  if (!row || row.legacyAccess) return { plan: 'LEGACY', status: 'LEGACY', readOnly: false, features: [...PLAN_FEATURES.PRO], readableFeatures: [...PLAN_FEATURES.PRO], paidPlan: null, periodStart: null, periodEnd: null, graceEnd: null, trialPlan: null, trialStart: null, trialEnd: null, nextPlan: null, nextPeriodStart: null, nextPeriodEnd: null, galleryQuotaMb: row?.galleryQuotaMb ?? config.galleryQuotaMb, galleryImageMaxMb: row?.galleryImageMaxMb ?? config.galleryImageMaxMb, staffAttendanceAddon: row?.staffAttendanceAddon ?? false, staffAttendanceSeats: row?.staffAttendanceSeats ?? 0 };
  const nextEffective = !!(row.nextPlan && row.nextPeriodStart && row.nextPeriodEnd && row.nextPeriodStart <= now);
  const paidPlan = nextEffective ? row.nextPlan : row.paidPlan;
  const periodStart = nextEffective ? row.nextPeriodStart : row.periodStart;
  const periodEnd = nextEffective ? row.nextPeriodEnd : row.periodEnd;
  const graceEnd = periodEnd ? new Date(periodEnd.getTime() + row.graceDays * DAY_MS) : null;
  const paidActive = !!(paidPlan && periodStart && periodEnd && periodStart <= now && now < periodEnd);
  const paidGrace = !!(paidPlan && periodStart && periodEnd && graceEnd && periodStart <= now && periodEnd <= now && now < graceEnd);
  const trialActive = !!(row.trialPlan && row.trialStart && row.trialEnd && row.trialStart <= now && now < row.trialEnd);
  let high = row.maxPlanEver;
  if (row.paidPlan && row.periodStart && row.periodStart <= now) high = higherPlan(high, row.paidPlan);
  if (nextEffective) high = higherPlan(high, row.nextPlan);
  if (row.trialPlan && row.trialStart && row.trialStart <= now) high = higherPlan(high, row.trialPlan);
  const validPaid = paidActive || paidGrace;
  const trialWins = trialActive && (!validPaid || planRank(row.trialPlan!) > planRank(paidPlan!));
  const status: EntitlementStatus = trialWins ? 'TRIAL' : paidActive ? 'ACTIVE' : paidGrace ? 'GRACE' : (paidPlan || row.trialPlan) ? 'EXPIRED' : 'UNASSIGNED';
  const readOnly = status === 'EXPIRED' || status === 'UNASSIGNED';
  const effective = trialWins ? row.trialPlan : validPaid ? paidPlan : null;
  const displayPlan = effective ?? (status === 'EXPIRED' ? (paidPlan ?? row.trialPlan ?? null) : null);
  return { plan: displayPlan, status, readOnly, features: effective ? [...PLAN_FEATURES[effective]] : [], readableFeatures: [...PLAN_FEATURES[high]], paidPlan, periodStart, periodEnd, graceEnd, trialPlan: row.trialPlan, trialStart: row.trialStart, trialEnd: row.trialEnd, nextPlan: nextEffective ? null : row.nextPlan, nextPeriodStart: nextEffective ? null : row.nextPeriodStart, nextPeriodEnd: nextEffective ? null : row.nextPeriodEnd, galleryQuotaMb: row.galleryQuotaMb ?? config.galleryQuotaMb, galleryImageMaxMb: row.galleryImageMaxMb ?? config.galleryImageMaxMb, staffAttendanceAddon: row.staffAttendanceAddon && !readOnly, staffAttendanceSeats: row.staffAttendanceSeats };
}
export function featureForPath(path: string): Feature {
  const p = path.replace(/^\/+/, '').split('?')[0].toLowerCase();
  if (/^parent-portal(?:\/|$)/.test(p)) return 'PARENT_PORTAL';
  if (/^inventory(?:\/|$)/.test(p)) return 'INVENTORY';
  if (/^accounting(?:\/|$)/.test(p)) return 'ACCOUNTING';
  if (/^(gallery|announcements)(?:\/|$)/.test(p)) return 'WEBSITE';
  if (/^(staff|accountant-reports\/academic-year-backup)(?:\/|$)/.test(p)) return 'ACCOUNTANT';
  if (/^seating(?:\/|$)/.test(p)) return 'EXAM_SEATING';
  if (/^observations(?:\/|$)/.test(p)) return 'OBSERVATIONS';
  if (/^fees\/notices(?:\/|$)/.test(p)) return 'ADVANCED_FEES';
  if (/^accountant-reports\/(defaulters|discounts)(?:\/|$)/.test(p)) return 'ADVANCED_FEES';
  if (/^(fees|accountant-reports)(?:\/|$)/.test(p)) return 'BASIC_FEES';
  return 'CORE';
}
export function checkSubscriptionAccess(access: Entitlements, method: string, path: string, role: string): string | null {
  const read = ['GET','HEAD','OPTIONS'].includes(method.toUpperCase());
  const p = path.replace(/^\/+/, '').split('?')[0].toLowerCase();
  // Account security and the status endpoint never depend on billing.
  if (/^auth(?:\/|$)/.test(p) || p === 'school/subscription') return null;
  if (access.status === 'LEGACY') return null;
  if (!read && access.readOnly) return 'Subscription access is read-only. Contact your school administrator.';
  if (role === 'ACCOUNTANT' && (read ? !access.readableFeatures.includes('ACCOUNTANT') && !access.features.includes('ACCOUNTANT') : !access.features.includes('ACCOUNTANT'))) return 'Dedicated accountant access is unavailable. Contact your school administrator.';
  // Historical fee notices can be read to explain receipts, even on Basic. New issuance is premium.
  if (read && /^fees\/notices(?:\/|$)/.test(p) && access.readableFeatures.includes('BASIC_FEES')) return null;
  const feature = featureForPath(p);
  if (read) return access.readableFeatures.includes(feature) || access.features.includes(feature) ? null : 'This feature is unavailable. Contact your school administrator.';
  return access.features.includes(feature) ? null : 'This feature is read-only or unavailable. Contact your school administrator.';
}
