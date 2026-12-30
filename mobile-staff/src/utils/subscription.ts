/** School-scoped entitlement returned by GET /school/subscription. The API, not
 * this UI model, is the security boundary. Unknown/stale access cannot write. */
export const FEATURES = [
  'CORE', 'OBSERVATIONS', 'BASIC_FEES', 'EXAM_SEATING', 'CERTIFICATES',
  'ACCOUNTANT', 'ADVANCED_FEES', 'ANALYTICS', 'PARENT_PORTAL', 'ACCOUNTING', 'INVENTORY', 'WEBSITE',
] as const;
export type Feature = typeof FEATURES[number];
export type Plan = 'LEGACY' | 'BASIC' | 'STANDARD' | 'PRO';
export type SubscriptionStatus = 'LEGACY' | 'ACTIVE' | 'TRIAL' | 'GRACE' | 'EXPIRED' | 'UNASSIGNED';
export type StaffRole = 'ADMIN' | 'TEACHER' | 'ACCOUNTANT' | 'PARENT';
export interface Entitlement {
  plan: Plan | null;
  status: SubscriptionStatus;
  readOnly: boolean;
  features: string[];
  readableFeatures: string[];
  paidPlan?: Plan | null;
  periodStart?: string | null;
  periodEnd?: string | null;
  graceEnd?: string | null;
  trialPlan?: Plan | null;
  trialStart?: string | null;
  trialEnd?: string | null;
  nextPlan?: Plan | null;
  nextPeriodStart?: string | null;
  nextPeriodEnd?: string | null;
  galleryQuotaMb?: number;
  planCatalog?: PlanConfig[];
}

const statuses: SubscriptionStatus[] = ['LEGACY', 'ACTIVE', 'TRIAL', 'GRACE', 'EXPIRED', 'UNASSIGNED'];
const plans: Plan[] = ['LEGACY', 'BASIC', 'STANDARD', 'PRO'];
function stringList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}
export function parseEntitlement(value: unknown): Entitlement {
  if (!value || typeof value !== 'object') throw new Error('Invalid school subscription response.');
  const s = value as Entitlement;
  if ((s.plan !== null && !plans.includes(s.plan)) || !statuses.includes(s.status) ||
      typeof s.readOnly !== 'boolean' || !stringList(s.features) ||
      (s.readableFeatures !== undefined && !stringList(s.readableFeatures))) {
    throw new Error('Invalid school subscription response.');
  }
  return { ...s, readableFeatures: s.readableFeatures ?? s.features };
}

export function canReadFeature(s: Entitlement | null, feature: Feature): boolean {
  return !!s && (s.readableFeatures.includes(feature) || s.features.includes(feature));
}
export function canWriteFeature(s: Entitlement | null, fresh: boolean, feature: Feature): boolean {
  return !!s && fresh && !s.readOnly &&
    !['EXPIRED', 'UNASSIGNED'].includes(s.status) && s.features.includes(feature);
}

/** A school administrator can collect basic fees without a dedicated accountant
 * on Basic. On other plans retain the existing admin fee-overview-only role. */
export function canCollectFees(s: Entitlement | null, fresh: boolean, role?: StaffRole): boolean {
  if (!canWriteFeature(s, fresh, 'BASIC_FEES')) return false;
  return role === 'ACCOUNTANT'
    ? canWriteFeature(s, fresh, 'ACCOUNTANT')
    : role === 'ADMIN' && s?.plan === 'BASIC';
}

/** The dedicated accountant workspace requires the current or historical read
 * entitlement. Basic admins may still open their school core/fee screens. */
export function canReadWorkspace(s: Entitlement | null, role?: StaffRole): boolean {
  return role === 'PARENT' ? canReadFeature(s, 'PARENT_PORTAL') : role === 'ACCOUNTANT' ? canReadFeature(s, 'ACCOUNTANT') : canReadFeature(s, 'CORE');
}

export function planLabel(plan: Plan | null | undefined): string {
  if (!plan) return 'No plan';
  return plan.charAt(0) + plan.slice(1).toLowerCase();
}

/** Revalidate exactly on known boundaries even when a screen stays open. */
export function nextEntitlementBoundary(s: Entitlement | null, now = Date.now()): number | null {
  if (!s) return null;
  const times = [s.periodStart, s.periodEnd, s.graceEnd, s.trialStart, s.trialEnd, s.nextPeriodStart, s.nextPeriodEnd]
    .filter((d): d is string => typeof d === 'string')
    .map((d) => Date.parse(d)).filter((t) => Number.isFinite(t) && t > now);
  return times.length ? Math.min(...times) : null;
}

export function entitlementEnd(s: Entitlement | null): string | null {
  if (!s) return null;
  if (s.status === 'TRIAL') return s.trialEnd ?? null;
  if (s.status === 'GRACE' || s.status === 'EXPIRED') return s.graceEnd ?? s.periodEnd ?? s.trialEnd ?? null;
  return s.periodEnd ?? null;
}

export interface PlanConfig {
  plan: Exclude<Plan,'LEGACY'>; monthlyPrice:number; annualPrice:number;
  midMonthlyPrice:number; midAnnualPrice:number; largeMonthlyPrice:number;
  largeAnnualPrice:number; trialDays:number; galleryQuotaMb:number; galleryImageMaxMb:number;
}
export const PLAN_COMPARISON = [
  {plan:'BASIC', features:['School, admissions, staff, attendance, exams, results, promotion & calendar','Observations & assessments','Fee setup, collection, balances & receipts']},
  {plan:'STANDARD', features:['Exam seating','Certificates','Dedicated accountant workspace, staff access & annual Excel backup (web)','Fee notices, arrears and detailed fee reports','Class / term analytics','Parent portal & bank payment proof']},
  {plan:'PRO', features:['Full accounting & financial statements','Inventory & stock tracking','Website integration, gallery & announcements']},
] as const;
/** Comparison-copy only. Actual entitlement checks remain server-controlled. */
export function planComparisonInheritance(plan: Exclude<Plan,'LEGACY'>): string | null {
  return plan === 'STANDARD' ? 'Everything in Basic, plus:' : plan === 'PRO' ? 'Everything in Standard, plus:' : null;
}
export function canViewPlanDetails(role?: StaffRole): boolean { return role === 'ADMIN'; }

export type SubscriptionAlert = { kind:"payment"|"trial"|"grace"|"expired"|"unassigned"; tone:"amber"|"red"; date?:string; plan?:Plan|null };
/** Admin dashboard notices only. Exact instants; an advance renewal is not overdue. */
export function subscriptionAlert(sub: Entitlement | null, now = Date.now()): SubscriptionAlert | null {
  if (!sub || sub.status === "LEGACY") return null;
  if (sub.status === "UNASSIGNED") return {kind:"unassigned",tone:"red"};
  if (sub.readOnly || sub.status === "EXPIRED") return {kind:"expired",tone:"red",date:sub.graceEnd??sub.periodEnd??sub.trialEnd??undefined,plan:sub.paidPlan??sub.trialPlan};
  const time = (s?:string|null) => s ? Date.parse(s) : NaN;
  const paidEnd=time(sub.periodEnd), nextStart=time(sub.nextPeriodStart), nextEnd=time(sub.nextPeriodEnd), graceEnd=time(sub.graceEnd), trialEnd=time(sub.trialEnd);
  const renewalRecorded=!!sub.nextPlan&&Number.isFinite(paidEnd)&&nextStart<=paidEnd&&nextEnd>paidEnd;
  if (!renewalRecorded && sub.paidPlan && paidEnd<=now && now<graceEnd) return {kind:"grace",tone:"amber",date:sub.graceEnd!,plan:sub.paidPlan};
  const candidates: SubscriptionAlert[]=[];
  const soon=(end:number)=>end>now&&end-now<=7*86_400_000;
  if (!renewalRecorded && sub.paidPlan && soon(paidEnd)) candidates.push({kind:"payment",tone:"amber",date:sub.periodEnd!,plan:sub.paidPlan});
  const nextCoversTrial=!!sub.nextPlan&&!!sub.trialPlan&&nextStart<=trialEnd&&nextEnd>trialEnd&&plans.indexOf(sub.nextPlan)>=plans.indexOf(sub.trialPlan);
  if (sub.status==="TRIAL"&&sub.trialPlan&&soon(trialEnd)&&!nextCoversTrial) candidates.push({kind:"trial",tone:"amber",date:sub.trialEnd!,plan:sub.trialPlan});
  return candidates.sort((a,b)=>time(a.date)-time(b.date))[0]??null;
}
