"use client";
import { Check, CreditCard } from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { useSchoolSubscription } from "@/hooks/useSchoolSubscription";
import { planComparisonFeatures, planComparisonInheritance, PLANS, PLAN_LABELS, PRICING_BANDS, money, STATUS_LABELS, formatDate } from "./subscriptionTypes";
import DataState from "@/components/ui/DataState";

export default function SchoolPlanComparisonPage() {
  const { user } = useAuth();
  const { data, error, mutate } = useSchoolSubscription(user?.role === "ADMIN");
  if (user?.role !== "ADMIN") return null;
  return <section className="space-y-5">
    <header><h1 className="text-2xl font-semibold text-slate-900" style={{fontFamily:"inherit"}}>Compare subscription plans</h1><p className="mt-2 text-slate-600">Review the features and published prices for your school. Contact Zentara to request a trial, upgrade or renewal.</p></header>
    {data && <section aria-label="Current school subscription" className="rounded-xl border border-slate-200 bg-white p-5">
      <h2 className="font-semibold text-slate-900">Current subscription</h2>
      <p className="mt-1 text-lg font-semibold text-teal-800">{data.plan?PLAN_LABELS[data.plan]:"No plan"} · {STATUS_LABELS[data.status]}</p>
      <dl className="mt-3 grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-3">
        {data.paidPlan&&<div><dt className="text-slate-600">Paid plan</dt><dd className="font-medium">{PLAN_LABELS[data.paidPlan]}</dd></div>}
        {data.periodEnd&&<div><dt className="text-slate-600">Paid until</dt><dd className="font-medium">{formatDate(data.periodEnd)} (Nepal time)</dd></div>}
        {data.graceEnd&&<div><dt className="text-slate-600">Grace ends</dt><dd className="font-medium">{formatDate(data.graceEnd)} (Nepal time)</dd></div>}
        {data.trialPlan&&data.trialEnd&&<div><dt className="text-slate-600">Trial ends</dt><dd className="font-medium">{PLAN_LABELS[data.trialPlan]} · {formatDate(data.trialEnd)}</dd></div>}
        {data.nextPlan&&data.nextPeriodStart&&<div><dt className="text-slate-600">Next paid term recorded</dt><dd className="font-medium">{PLAN_LABELS[data.nextPlan]} · {formatDate(data.nextPeriodStart)} – {formatDate(data.nextPeriodEnd)}</dd></div>}
        {data.staffAttendanceAddon&&<div><dt className="text-slate-600">Attend Xpress add-on</dt><dd className="font-medium">{data.staffAttendanceSeats} seats · separate provisioning</dd></div>}
      </dl>
    </section>}
    {!data?.planCatalog ? <div className="card"><DataState kind={error?"error":"loading"} title={error?"Could not load plans":"Loading plans…"} retry={error?()=>void mutate():undefined}/></div> : <div className="grid gap-4 lg:grid-cols-3">
      {PLANS.map(plan=> {
        const config = data.planCatalog!.find(entry=>entry.plan===plan);
        if(!config)return null;
        return <article key={plan} className={`rounded-xl border bg-white p-5 shadow-sm ${data.plan===plan?"border-teal-600 ring-1 ring-teal-600":"border-slate-200"}`}>
          <div className="flex items-center justify-between gap-2"><span className="flex items-center gap-2 text-xl font-semibold text-slate-900"><CreditCard size={20} className="text-teal-700"/>{PLAN_LABELS[plan]}</span>{data.plan===plan&&<span className="rounded-full bg-teal-100 px-2 py-1 text-xs font-semibold text-teal-900">Current access</span>}</div>
          <div className="mt-4 rounded-lg bg-slate-50 p-3 text-sm space-y-3">{PRICING_BANDS.map(band=><div key={band.id}><p className="text-slate-600">{band.label}</p><p className="mt-1 font-semibold">{money(config[band.monthly])}/mo · {money(config[band.annual])}/yr</p></div>)}<p className="text-slate-600">Above 1,000 students: custom quote</p></div>
          {planComparisonInheritance(plan)&&<p className="mt-5 text-sm font-semibold text-teal-800">{planComparisonInheritance(plan)}</p>}
          <ul className={plan==="BASIC"?"mt-5 space-y-3":"mt-3 space-y-3"}>{planComparisonFeatures(plan).map(f=><li key={f.key} className="flex gap-2 text-sm text-slate-700"><Check size={17} className="mt-0.5 shrink-0 text-teal-700"/>{f.label}</li>)}</ul>
          {plan!=="BASIC"&&<p className="mt-4 text-sm text-teal-800">{config.trialDays? `Default trial: ${config.trialDays} days. Ask Zentara about eligibility.`:"Ask Zentara about trial availability."}</p>}
          {plan==="PRO"&&<p className="mt-2 text-sm text-slate-600">Default website media allowance: {config.galleryQuotaMb} MiB; individual school limits may vary.</p>}
        </article>
      })}
    </div>}
    <p className="text-sm text-slate-600">Published pricing is indicative. A trial does not extend the existing paid term. No plan change or payment is initiated here.</p>
  </section>;
}
