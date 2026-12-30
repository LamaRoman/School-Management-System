export const PLANS = ["BASIC", "STANDARD", "PRO"] as const;
export type PaidPlan = typeof PLANS[number];
export type Feature = "CORE" | "OBSERVATIONS" | "BASIC_FEES" | "EXAM_SEATING" | "CERTIFICATES" | "ACCOUNTANT" | "ADVANCED_FEES" | "ANALYTICS" | "ACCOUNTING" | "INVENTORY" | "WEBSITE" | "PARENT_PORTAL";
export type SubscriptionStatus = "LEGACY" | "ACTIVE" | "TRIAL" | "GRACE" | "EXPIRED" | "UNASSIGNED";

export interface Entitlements {
  plan: PaidPlan | "LEGACY" | null;
  status: SubscriptionStatus;
  readOnly: boolean;
  features: string[];
  readableFeatures: string[];
  paidPlan?: PaidPlan | null;
  periodStart?: string | null;
  periodEnd?: string | null;
  graceEnd?: string | null;
  trialPlan?: PaidPlan | null;
  trialStart?: string | null;
  trialEnd?: string | null;
  nextPlan?: PaidPlan | null;
  nextPeriodStart?: string | null;
  nextPeriodEnd?: string | null;
  galleryQuotaMb?: number;
  galleryImageMaxMb?: number;
  staffAttendanceAddon?: boolean;
  planCatalog?: PlanConfig[];
  staffAttendanceSeats?: number | null;
}

export interface PlanConfig {
  plan: PaidPlan;
  monthlyPrice: number;
  annualPrice: number;
  midMonthlyPrice: number;
  midAnnualPrice: number;
  largeMonthlyPrice: number;
  largeAnnualPrice: number;
  galleryImageMaxMb: number;
  trialDays: number;
  galleryQuotaMb: number;
}

export const PLAN_LABELS: Record<PaidPlan | "LEGACY", string> = { BASIC: "Basic", STANDARD: "Standard", PRO: "Pro", LEGACY: "Legacy access" };
export const STATUS_LABELS: Record<SubscriptionStatus, string> = { LEGACY: "Existing access", ACTIVE: "Active", TRIAL: "Trial", GRACE: "Grace period", EXPIRED: "Expired", UNASSIGNED: "No plan assigned" };

export const FEATURES: { key: Feature; label: string; plan: PaidPlan }[] = [
  { key: "CORE", label: "School, admissions, staff, attendance, exams, results, promotion & calendar", plan: "BASIC" },
  { key: "OBSERVATIONS", label: "Observations & assessments", plan: "BASIC" },
  { key: "BASIC_FEES", label: "Fee setup, collection, balances & receipts", plan: "BASIC" },
  { key: "EXAM_SEATING", label: "Exam seating", plan: "STANDARD" },
  { key: "CERTIFICATES", label: "Certificates", plan: "STANDARD" },
  { key: "ACCOUNTANT", label: "Dedicated accountant workspace, staff access & annual Excel backup (web)", plan: "STANDARD" },
  { key: "ADVANCED_FEES", label: "Fee notices, arrears and detailed fee reports", plan: "STANDARD" },
  { key: "ANALYTICS", label: "Class / term analytics", plan: "STANDARD" },
  { key: "PARENT_PORTAL", label: "Parent portal & bank payment proof", plan: "STANDARD" },
  { key: "ACCOUNTING", label: "Full accounting & financial statements", plan: "PRO" },
  { key: "INVENTORY", label: "Inventory & stock tracking", plan: "PRO" },
  { key: "WEBSITE", label: "Website integration, gallery & announcements", plan: "PRO" },
];

/** Comparison-copy only: tiers inherit lower features, but the cards list additions once. */
export function planComparisonFeatures(plan: PaidPlan) {
  return FEATURES.filter(feature => feature.plan === plan);
}
export function planComparisonInheritance(plan: PaidPlan): string | null {
  return plan === "STANDARD" ? "Everything in Basic, plus:" : plan === "PRO" ? "Everything in Standard, plus:" : null;
}

export function canRead(subscription: Entitlements | undefined, feature: Feature): boolean {
  return !!subscription && (subscription.features.includes(feature) || subscription.readableFeatures?.includes(feature) === true);
}

export function canWrite(subscription: Entitlements | undefined, feature: Feature): boolean {
  return !!subscription && !subscription.readOnly && subscription.features.includes(feature);
}

const featurePaths: [string, Feature][] = [
  ["/accountant/parents", "PARENT_PORTAL"], ["/admin/parent-results", "PARENT_PORTAL"], ["/parent", "PARENT_PORTAL"],
  ["/admin/seating", "EXAM_SEATING"], ["/admin/certificates", "CERTIFICATES"],
  ["/admin/observations", "OBSERVATIONS"], ["/teacher/observations", "OBSERVATIONS"],
  ["/admin/gallery", "WEBSITE"], ["/admin/announcements", "WEBSITE"],
  ["/accountant/excel-backup", "ACCOUNTANT"], ["/accountant/accounting", "ACCOUNTING"], ["/accountant/reports", "ADVANCED_FEES"],
  ["/accountant/fees", "BASIC_FEES"], ["/accountant/receipts", "BASIC_FEES"], ["/admin/fees", "BASIC_FEES"],
];

export function featureForPath(pathname: string): Feature {
  return featurePaths.find(([path]) => pathname === path || pathname.startsWith(path + "/"))?.[1] ?? "CORE";
}

export const formatDate = (value?: string | null) => {
  if (!value || Number.isNaN(new Date(value).getTime())) return "—";
  return new Intl.DateTimeFormat("en-NP", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kathmandu" }).format(new Date(value));
};

export const money = (amount: number) => "NPR " + new Intl.NumberFormat("en-NP", { maximumFractionDigits: 2 }).format(amount);

export const PRICING_BANDS = [
  { id: "small", label: "Up to 300 students", monthly: "monthlyPrice", annual: "annualPrice" },
  { id: "mid", label: "301–600 students", monthly: "midMonthlyPrice", annual: "midAnnualPrice" },
  { id: "large", label: "601–1,000 students", monthly: "largeMonthlyPrice", annual: "largeAnnualPrice" },
] as const;

export function quoteBand(studentCount: number): "small" | "mid" | "large" | "custom" {
  return studentCount <= 300 ? "small" : studentCount <= 600 ? "mid" : studentCount <= 1000 ? "large" : "custom";
}

export function nepalInput(iso?: string | null) {
  const date = iso ? new Date(iso) : new Date();
  return Number.isNaN(date.getTime()) ? "" : new Date(date.getTime() + 345 * 60_000).toISOString().slice(0, 16);
}
export function isoFromNepal(value: string) {
  return new Date(value + ":00+05:45").toISOString();
}
export function periodAfter(date: string, months: number) {
  const d = new Date(date + ":00Z");
  if (Number.isNaN(d.getTime())) return "";
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return d.toISOString().slice(0,16);
}

/** Select the exact base expiry during grace and before expiry; trial
 * conversion or a new term starts on the recorded activation date. */
export function paidTermAnchor(sub: Entitlements, plan: PaidPlan, action: string, now = Date.now()): string | null {
  const end = sub.periodEnd && Date.parse(sub.periodEnd);
  if (action === "schedule_plan") return sub.periodEnd ?? null;
  if (sub.paidPlan === plan && end && sub.graceEnd && now < Date.parse(sub.graceEnd) && (!sub.periodStart || Date.parse(sub.periodStart) <= now)) return sub.periodEnd!;
  return null;
}

export type SubscriptionAlert = { kind:"payment"|"trial"|"grace"|"expired"|"unassigned"; tone:"amber"|"red"; date?:string; plan?:PaidPlan|null };
/** Admin dashboard notices only. Exact instants; an advance renewal is not overdue. */
export function subscriptionAlert(sub: Entitlements | undefined, now = Date.now()): SubscriptionAlert | null {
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
  const nextCoversTrial=!!sub.nextPlan&&!!sub.trialPlan&&nextStart<=trialEnd&&nextEnd>trialEnd&&PLANS.indexOf(sub.nextPlan)>=PLANS.indexOf(sub.trialPlan);
  if (sub.status==="TRIAL"&&sub.trialPlan&&soon(trialEnd)&&!nextCoversTrial) candidates.push({kind:"trial",tone:"amber",date:sub.trialEnd!,plan:sub.trialPlan});
  return candidates.sort((a,b)=>time(a.date)-time(b.date))[0]??null;
}
