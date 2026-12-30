"use client";
import { Clock, LockKeyhole, AlertTriangle } from "lucide-react";
import Link from "next/link";
import { useAuth } from "@/hooks/useAuth";
import type { ReactNode } from "react";
import DataState from "@/components/ui/DataState";
import { canRead, canWrite, FEATURES, formatDate, PLAN_LABELS, subscriptionAlert, type Entitlements, type Feature } from "./subscriptionTypes";

export function SchoolSubscriptionBanner({ subscription }: { subscription: Entitlements }) {
  const { user } = useAuth();
  const admin = user?.role === "ADMIN";
  if (!admin) return subscription.readOnly ? <section role="status" className="mb-4 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">Records are available to view. Editing is restricted. Contact your school administrator.</section> : null;
  const alert = subscriptionAlert(subscription);
  if (!alert) return null;
  const critical = alert.tone === "red";
  const Icon = critical ? LockKeyhole : alert.kind === "grace" ? AlertTriangle : Clock;
  const plan = alert.plan ? PLAN_LABELS[alert.plan] : "Subscription";
  const title = alert.kind === "unassigned" ? "No subscription assigned" : alert.kind === "expired" ? "Subscription expired" : alert.kind === "grace" ? `${plan} grace period` : alert.kind === "trial" ? `${plan} trial ending soon` : `${plan} renewal due soon`;
  const message = alert.kind === "unassigned" || alert.kind === "expired" ? "Records remain available to view. Contact Zentara to restore editing access." : alert.kind === "trial" ? "Contact Zentara if you want to continue using the trial features." : alert.kind === "grace" ? "Renew before grace ends to avoid interrupted editing. If you have paid, ask Zentara to record your renewal." : "Arrange renewal before the paid period ends. If you have paid, ask Zentara to record it.";
  return <section role="status" className={`mx-0 mb-4 flex flex-wrap items-start gap-2.5 rounded-xl border p-3 text-sm print:hidden ${critical ? "border-red-300 bg-red-50 text-red-950" : "border-amber-300 bg-amber-50 text-amber-950"}`} aria-label="Subscription alert">
    <Icon size={19} className="mt-0.5 shrink-0" aria-hidden="true"/>
    <div className="min-w-0 flex-1">
      <p className="font-semibold">{title}</p>
      {alert.date && <p className="mt-0.5">{alert.kind === "expired" ? "Access ended" : alert.kind === "grace" ? "Grace ends" : alert.kind === "trial" ? "Trial ends" : "Paid term ends"} <time dateTime={alert.date}>{formatDate(alert.date)}</time> (Nepal time).</p>}
      <p className="mt-1">{message}</p>
    </div>
    <Link href="/admin/subscription" className={`shrink-0 rounded-lg border px-3 py-2 font-semibold hover:bg-white ${critical?"border-red-400 text-red-900":"border-amber-400 text-amber-900"}`}>View subscription</Link>
  </section>;

}

export function SubscriptionFeatureGate({ subscription, feature, children }: { subscription: Entitlements; feature: Feature; children: ReactNode }) {
  const { user } = useAuth();
  const admin = user?.role === "ADMIN";
  const readable = canRead(subscription, feature);
  const writable = canWrite(subscription, feature);
  const config = FEATURES.find(item => item.key === feature);
  if (!readable) return <section role="status" className="card p-7 text-center print:hidden">
    <LockKeyhole className="mx-auto mb-3 text-slate-500" size={28} aria-hidden="true"/>
    <h2 className="font-semibold text-slate-900">{admin ? `${config?.label ?? "This workspace"} is not included in your current plan` : "This feature is unavailable"}</h2>
    <p className="mt-2 text-sm text-slate-600">{admin ? `Compare plans to review access to this feature.` : "Contact your school administrator."}</p>
  </section>;
  return <>
    {!writable && !subscription.readOnly && <p role="status" className="mb-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900 print:hidden">Previous records are available to view. {admin ? `Upgrade to ${config ? PLAN_LABELS[config.plan] : "the appropriate plan"} to make changes here.` : "Editing is restricted. Contact your school administrator."}</p>}
    {children}
  </>;
}

export function SubscriptionLoadState({ error, retry }: { error: unknown; retry: () => void }) {
  return <div className="card m-4"><DataState kind={error ? "error" : "loading"} title={error ? "Could not verify your subscription" : "Checking school access…"} detail={error ? "Retry to securely load this workspace." : undefined} retry={error ? retry : undefined}/></div>;
}
