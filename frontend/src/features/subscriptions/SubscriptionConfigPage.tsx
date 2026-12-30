"use client";

import { useState } from "react";
import useSWR from "swr";
import toast from "react-hot-toast";
import { Check, Settings2 } from "lucide-react";
import { api, getErrorMessage } from "@/lib/api";
import { useConfirm } from "@/components/ui/ConfirmDialog";
import DataState from "@/components/ui/DataState";
import { FEATURES, PLANS, PLAN_LABELS, PRICING_BANDS, money, type PlanConfig } from "./subscriptionTypes";

function PlanCard({ config, onSaved }: { config: PlanConfig; onSaved: () => void }) {
  const confirm = useConfirm();
  const [saving, setSaving] = useState(false);
  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const form = new FormData(event.currentTarget);
    const body = {
      monthlyPrice: Number(form.get("monthlyPrice")), annualPrice: Number(form.get("annualPrice")),
      midMonthlyPrice: Number(form.get("midMonthlyPrice")), midAnnualPrice: Number(form.get("midAnnualPrice")),
      largeMonthlyPrice: Number(form.get("largeMonthlyPrice")), largeAnnualPrice: Number(form.get("largeAnnualPrice")),
      galleryImageMaxMb: config.plan === "PRO" ? Number(form.get("galleryImageMaxMb")) : config.galleryImageMaxMb,
      trialDays: config.plan === "BASIC" ? 0 : Number(form.get("trialDays")),
      galleryQuotaMb: config.plan === "PRO" ? Number(form.get("galleryQuotaMb")) : config.galleryQuotaMb,
    };
    if (!(await confirm({
      title: `Save ${PLAN_LABELS[config.plan]} settings?`,
      message: "New prices and default trial durations apply to future setup. The gallery default sets the shared storage allowance where no custom school quota exists. Existing payment and trial history is retained.",
      confirmLabel: "Save settings", variant: "info",
    }))) return;
    setSaving(true);
    try {
      await api.put(`/super-admin/subscriptions/config/${config.plan}`, body);
      toast.success("Plan settings saved", { id: "subscription-plan-settings" });
      onSaved();
    } catch (err) { toast.error(getErrorMessage(err, "Could not save plan settings")); }
    finally { setSaving(false); }
  }
  return <form onSubmit={save} className="card min-w-0 self-start overflow-hidden">
    <header className="border-b border-slate-100 p-5">
      <span className={`rounded-full px-3 py-1 text-xs font-semibold ${config.plan === "STANDARD" ? "bg-teal-100 text-teal-800" : "bg-slate-100 text-slate-700"}`}>{PLAN_LABELS[config.plan]}</span>
      <p className="mt-3 text-2xl font-bold tabular-nums text-slate-900">{money(config.monthlyPrice)}<span className="text-sm font-medium text-slate-500"> / month</span></p>
      <p className="mt-1 text-sm text-slate-600">{money(config.annualPrice)} / year · up to 300 students</p>
    </header>
    <div className="space-y-2 p-4 text-sm">
      {config.plan !== "BASIC" && <p className="font-semibold text-teal-800">Everything in {config.plan === "STANDARD" ? "Basic" : "Standard"}, plus:</p>}
      {FEATURES.filter(item => item.plan === config.plan).map(item => <p key={item.key} className="flex gap-2 text-slate-700"><Check size={16} className="mt-0.5 shrink-0 text-teal-700"/>{item.label}</p>)}
    </div>
    <div className="space-y-3 border-t border-slate-100 p-5">
      <p className="flex items-center gap-2 text-sm font-semibold text-slate-800"><Settings2 size={17}/> Default pricing & limits</p>
      {PRICING_BANDS.map(band => <fieldset key={band.id} className="grid grid-cols-2 gap-2 rounded-lg border border-slate-200 p-2">
        <legend className="px-1 text-xs font-semibold text-slate-700">{band.label}</legend>
        <label className="block text-xs font-medium text-slate-700">Monthly (NPR)<input type="number" name={band.monthly} required min={0} step={1} defaultValue={config[band.monthly]} className="input mt-1"/></label>
        <label className="block text-xs font-medium text-slate-700">Annual (NPR)<input type="number" name={band.annual} required min={0} step={1} defaultValue={config[band.annual]} className="input mt-1"/></label>
      </fieldset>)}
      <p className="text-xs text-slate-600">Over 1,000 students: custom quote, agreed and recorded by Super Admin. Enrollment bands guide pricing; they are not student enrollment caps.</p>
      {config.plan !== "BASIC" && <label className="block text-sm font-medium text-slate-700">Default trial duration (days)<input type="number" name="trialDays" required min={1} max={365} step={1} defaultValue={config.trialDays} className="input mt-1"/></label>}
      {config.plan === "PRO" && <>
        <label className="block text-sm font-medium text-slate-700">Shared website media allowance (MiB)<input type="number" name="galleryQuotaMb" required min={0} max={10240} step={1} defaultValue={config.galleryQuotaMb} className="input mt-1"/><span className="mt-1 block text-xs font-normal text-slate-600">Gallery and announcements share this allowance (500 MiB default).</span></label>
        <label className="block text-sm font-medium text-slate-700">Maximum compressed image (MiB)<input className="input mt-1" type="number" name="galleryImageMaxMb" required min={1} max={15} step={1} defaultValue={config.galleryImageMaxMb}/><span className="mt-1 block text-xs font-normal text-slate-600">Raw photo uploads are limited to 15 MiB and automatically resized/compressed. No video uploads.</span></label>
      </>}
      <button className="btn-primary w-full" disabled={saving}>{saving ? "Saving…" : "Save settings"}</button>
    </div>
  </form>;
}

export default function SubscriptionConfigPage() {
  const { data: configs, error, mutate } = useSWR<PlanConfig[]>("/super-admin/subscriptions/config");
  return <div>
    <header className="mb-5"><h1 className="text-2xl font-display font-bold text-slate-900">Subscription plans</h1><p className="mt-1 text-sm text-slate-600">Manage pricing, default trial duration and media allowance. Assign, renew or extend individual schools from their school details.</p></header>
    {!configs ? <div className="card"><DataState kind={error ? "error" : "loading"} title={error ? "Could not load plan settings" : "Loading subscription plans…"} retry={error ? () => void mutate() : undefined}/></div> : configs.length === 0 ? <div className="card"><DataState kind="empty" title="No subscription plans configured" detail="Check the subscription configuration on the server." /></div> : <div className="grid items-start gap-4 lg:grid-cols-3">{PLANS.map(plan => configs.find(config => config.plan === plan)).filter((config): config is PlanConfig => !!config).map(config => <PlanCard key={JSON.stringify(config)} config={config} onSaved={() => void mutate()}/>)}</div>}
    {configs && configs.length > 0 && <section className="card mt-5 overflow-hidden">
      <div className="p-4"><h2 className="font-semibold text-slate-900">Compare feature access</h2><p className="mt-1 text-sm text-slate-600">Each package includes the features of the package below it.</p></div>
      <div className="overflow-x-auto"><table className="w-full min-w-[520px] text-left text-sm">
        <thead className="bg-slate-50"><tr><th scope="col" className="px-4 py-2.5 font-semibold">Feature</th>{PLANS.map(plan => <th key={plan} scope="col" className="px-3 py-2.5 text-center font-semibold">{PLAN_LABELS[plan]}</th>)}</tr></thead>
        <tbody>{FEATURES.map(feature => <tr key={feature.key} className="border-t border-slate-100"><th scope="row" className="px-4 py-2.5 font-medium text-slate-700">{feature.label}</th>{PLANS.map(plan => {const included = PLANS.indexOf(feature.plan) <= PLANS.indexOf(plan);return <td key={plan} className="px-3 py-2.5 text-center">{included ? <><Check size={17} className="mx-auto text-teal-700" aria-hidden="true"/><span className="sr-only">Included</span></> : <span aria-label="Not included" className="text-slate-400">—</span>}</td>})}</tr>)}</tbody>
      </table></div>
    </section>}
    <section className="card mt-5 p-5 text-sm text-slate-700"><h2 className="font-semibold text-slate-900">Optional Attend Xpress staff attendance add-on</h2><p className="mt-2">Available with any active plan. NPR 500/month or NPR 5,000/year for the first 25 staff; additional staff NPR 20/month or NPR 200/year each. Manage add-on entitlement and seats in the school's subscription panel. The actual Attend Xpress connection will be provisioned separately.</p></section>
    <section className="card mt-5 p-5 text-sm text-slate-700"><h2 className="font-semibold text-slate-900">Subscription lifecycle</h2><p className="mt-2">A paid plan has an agreed start and end date. A Standard or Pro trial temporarily grants that package without charging. The paid plan resumes after the trial if it is still active. After the paid plan and grace period expire, previously accessible records remain available to read; changes are restricted until renewal.</p><p className="mt-2">Record payments against each school when confirmed. Renewal reminders are suppressed for renewed periods; no automatic charge is taken. Website allowance may be overridden for individual schools.</p></section>
  </div>;
}
