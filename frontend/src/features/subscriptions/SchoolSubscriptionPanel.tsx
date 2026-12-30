"use client";

import { useState } from "react";
import useSWR from "swr";
import toast from "react-hot-toast";
import Link from "next/link";
import { CreditCard, History, ShieldCheck } from "lucide-react";
import DataState from "@/components/ui/DataState";
import SubscriptionReminderHistory from "./SubscriptionReminderHistory";
import { useConfirm } from "@/components/ui/ConfirmDialog";
import { api, getErrorMessage } from "@/lib/api";
import { PLANS, PLAN_LABELS, STATUS_LABELS, FEATURES, PRICING_BANDS, formatDate, money, nepalInput, isoFromNepal, periodAfter, paidTermAnchor, quoteBand, type Entitlements, type PaidPlan, type PlanConfig } from "./subscriptionTypes";

type Action = "set_plan" | "renew" | "grant_trial" | "end_trial" | "extend_trial" | "set_quota" | "schedule_plan" | "cancel_scheduled" | "set_staff_addon" | "shorten_trial";
type Event = { id: string; action: string; reason?: string; amount?: number | null; reference?: string | null; createdAt: string };
type Detail = { studentCount?: number; subscription: Record<string, unknown> | null; entitlements: Entitlements; events: Event[] };

const actions: { id: Action; title: string }[] = [
  { id: "set_plan", title: "Assign or change paid plan" }, { id: "renew", title: "Record payment & renew" },
  { id: "schedule_plan", title: "Schedule next paid plan" }, { id: "cancel_scheduled", title: "Cancel scheduled plan" },
  { id: "grant_trial", title: "Grant Standard / Pro trial" }, { id: "extend_trial", title: "Extend trial" },
  { id: "shorten_trial", title: "Shorten trial" },
  { id: "end_trial", title: "End trial now" }, { id: "set_quota", title: "Set school media allowance" },
  { id: "set_staff_addon", title: "Configure staff attendance add-on" },
];

const isPaidAction = (action: Action) => ["set_plan", "renew", "schedule_plan"].includes(action);

export default function SchoolSubscriptionPanel({ schoolId, schoolName, disabled = false }: { schoolId: string; schoolName: string; disabled?: boolean }) {
  const path = `/super-admin/schools/${schoolId}/subscription`;
  const { data, error, mutate } = useSWR<Detail>(path);
  const { data: configs } = useSWR<PlanConfig[]>("/super-admin/subscriptions/config");
  const [action, setAction] = useState<Action | "">("");
  const selected = actions.find(item => item.id === action);
  const sub = data?.entitlements;
  const stateTone = sub?.readOnly ? "bg-amber-50 text-amber-900" : "bg-[#e4f2ee] text-teal-900";
  return <section className="mt-4 border-t border-slate-100 pt-4">
    <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
      <div><h3 className="flex items-center gap-2 font-semibold text-slate-900"><CreditCard size={18} className="text-teal-700"/> Subscription</h3><p className="mt-1 text-sm text-slate-600">Plan access, trials and payment record.</p></div>
      <Link href="/super-admin/subscriptions" className="text-sm font-semibold text-teal-700 hover:underline">Plan settings</Link>
    </div>
    {!sub ? <DataState kind={error ? "error" : "loading"} title={error ? "Could not load subscription" : "Loading subscription…"} retry={error ? () => void mutate() : undefined}/> : <>
      <div className="rounded-xl border border-slate-200 p-3">
        <div className="flex flex-wrap items-center gap-2"><span className="font-semibold text-slate-900">{sub.plan ? PLAN_LABELS[sub.plan] : "No plan"}</span><span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${stateTone}`}>{STATUS_LABELS[sub.status]}</span>{sub.readOnly && <span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-700">Read-only</span>}</div>
        <dl className="mt-3 grid gap-3 text-sm sm:grid-cols-2">
          {data?.studentCount !== undefined && <div><dt className="text-xs text-slate-600">Active students</dt><dd className="font-medium">{data.studentCount.toLocaleString()} · {PRICING_BANDS.find(item => item.id === quoteBand(data.studentCount ?? 0))?.label ?? "Custom quote"}</dd></div>}
          <div><dt className="text-xs text-slate-600">Paid plan</dt><dd className="font-medium">{sub.paidPlan ? PLAN_LABELS[sub.paidPlan] : "—"}</dd></div>
          <div><dt className="text-xs text-slate-600">Paid from</dt><dd className="font-medium">{formatDate(sub.periodStart)}</dd></div>
          <div><dt className="text-xs text-slate-600">Paid until</dt><dd className="font-medium">{formatDate(sub.periodEnd)}</dd></div>
          <div><dt className="text-xs text-slate-600">Grace ends</dt><dd className="font-medium">{formatDate(sub.graceEnd)}</dd></div>
          <div><dt className="text-xs text-slate-600">Trial plan</dt><dd className="font-medium">{sub.trialPlan ? PLAN_LABELS[sub.trialPlan] : "—"}</dd></div>
          <div><dt className="text-xs text-slate-600">Trial starts / ends</dt><dd className="font-medium">{formatDate(sub.trialStart)} – {formatDate(sub.trialEnd)}</dd></div>
          {sub.nextPlan && <><div><dt className="text-xs text-slate-600">Scheduled plan</dt><dd className="font-medium">{PLAN_LABELS[sub.nextPlan]}</dd></div><div><dt className="text-xs text-slate-600">Scheduled period</dt><dd className="font-medium">{formatDate(sub.nextPeriodStart)} – {formatDate(sub.nextPeriodEnd)}</dd></div></>}
          <div><dt className="text-xs text-slate-600">Shared website media limit</dt><dd className="font-medium">{(sub.galleryQuotaMb ?? 0).toLocaleString()} MiB</dd></div>
          <div><dt className="text-xs text-slate-600">Compressed image max</dt><dd className="font-medium">{sub.galleryImageMaxMb ?? 2} MiB</dd></div>
          <div><dt className="text-xs text-slate-600">Attend Xpress add-on</dt><dd className="font-medium">{sub.staffAttendanceAddon ? `Assigned · ${sub.staffAttendanceSeats ?? 25} seats (provisioning separate)` : data?.subscription?.staffAttendanceAddon ? "Assigned · inactive until renewal" : "Not assigned"}</dd></div>
        </dl>
        {sub.status === "LEGACY" && <p className="mt-3 text-xs text-slate-600">Existing full access remains until you explicitly assign a subscription.</p>}
        <p className="mt-2 text-xs text-slate-500">All times in Nepal time. Subscription expiry never deletes school data.</p>
        <details className="mt-3 border-t border-slate-100 pt-2 text-xs">
          <summary className="cursor-pointer font-semibold text-slate-700"><ShieldCheck className="mr-1 inline" size={14}/> Feature access</summary>
          <ul className="mt-2 grid gap-2 sm:grid-cols-2">{FEATURES.map(feature => <li key={feature.key} className="flex items-start justify-between gap-3 rounded-md border border-slate-100 bg-white px-2.5 py-2"><span className="min-w-0 leading-relaxed text-slate-700">{feature.label}</span><span className={sub.features.includes(feature.key) && !sub.readOnly ? "shrink-0 rounded-full bg-teal-50 px-2 py-0.5 font-semibold text-teal-800" : "shrink-0 rounded-full bg-slate-100 px-2 py-0.5 text-slate-600"}>{sub.features.includes(feature.key) && !sub.readOnly ? "Enabled" : sub.features.includes(feature.key) || sub.readableFeatures?.includes(feature.key) ? "Read-only" : "Locked"}</span></li>)}</ul>
        </details>
      </div>
      {!disabled && <div className="mt-3">
        <label className="block text-sm font-medium text-slate-700">Manage subscription<select className="input mt-1" value={action} onChange={event => setAction(event.target.value as Action | "")}><option value="">Select an action</option>{actions.filter(item => sub.status !== "LEGACY" || item.id === "set_plan").filter(item => item.id !== "schedule_plan" || !!sub.periodEnd && Date.parse(sub.periodEnd) > Date.now()).filter(item => item.id !== "renew" || !!sub.paidPlan).filter(item => !["extend_trial","shorten_trial","end_trial"].includes(item.id) || !!sub.trialPlan && !!sub.trialEnd && Date.parse(sub.trialEnd) > Date.now()).filter(item => item.id !== "cancel_scheduled" || !!sub.nextPlan).map(item => <option key={item.id} value={item.id}>{item.title}</option>)}</select></label>
        {selected && <ActionForm key={`${schoolId}:${selected.id}`} schoolName={schoolName} action={selected.id} title={selected.title} path={path} sub={sub} configs={configs} configuredAddon={data?.subscription?.staffAttendanceAddon === true} studentCount={data?.studentCount} graceDays={typeof data?.subscription?.graceDays === "number" ? data.subscription.graceDays : 7} onSaved={() => { setAction(""); void mutate(); }} onCancel={() => setAction("")} />}
      </div>}
      <details className="mt-4">
        <summary className="cursor-pointer text-sm font-semibold text-slate-800"><History size={15} className="mr-1 inline"/> Subscription history ({data?.events?.length ?? 0})</summary>
        <div className="mt-2 divide-y divide-slate-100 rounded-lg border border-slate-200">{data?.events?.length ? data.events.map(event => <div className="space-y-1 p-3 text-sm" key={event.id}><p className="font-semibold text-slate-800">{actions.find(item => item.id === event.action)?.title ?? event.action.replaceAll("_", " ")}</p><p className="text-xs text-slate-500">{formatDate(event.createdAt)}</p>{event.reason && <p className="break-words text-slate-700">{event.reason}</p>}{event.amount != null && <p className="font-medium text-slate-700">{money(event.amount)}{event.reference ? ` · ${event.reference}` : ""}</p>}</div>) : <p className="p-3 text-sm text-slate-600">No recorded subscription changes yet.</p>}</div>
      </details>
      <SubscriptionReminderHistory key={schoolId} schoolId={schoolId}/>
    </>}
  </section>;
}

function ActionForm({ action, title, path, schoolName, sub, configs, configuredAddon, studentCount, graceDays, onSaved, onCancel }: {
  action: Action; title: string; path: string; schoolName: string; sub: Entitlements; configs?: PlanConfig[]; configuredAddon: boolean; studentCount?: number; graceDays: number; onSaved: () => void; onCancel: () => void;
}) {
  const confirm = useConfirm();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [plan, setPlan] = useState<PaidPlan>(action === "grant_trial" ? "STANDARD" : action === "renew" ? sub.paidPlan ?? "BASIC" : sub.paidPlan ?? "BASIC");
  const [startAt, setStart] = useState(() => nepalInput(paidTermAnchor(sub, action === "grant_trial" ? "STANDARD" : sub.paidPlan ?? "BASIC", action)));
  const [period, setPeriod] = useState("monthly");
  const [band, setBand] = useState(() => studentCount === undefined ? "small" : quoteBand(studentCount));
  const [addonEnabled, setAddonEnabled] = useState(configuredAddon);
  const [useDefaultQuota, setUseDefaultQuota] = useState(false);
  const [addonSeats, setAddonSeats] = useState(sub.staffAttendanceSeats || 25);
  const [endAt, setEnd] = useState(() => periodAfter(startAt, 1));
  const config = configs?.find(item => item.plan === plan);
  const paid = isPaidAction(action);
  const bandConfig = PRICING_BANDS.find(item => item.id === band);
  const suggestedAmount = config && bandConfig && period !== "custom" ? config[period === "annual" ? bandConfig.annual : bandConfig.monthly] : undefined;
  const [durationDays, setDuration] = useState<number | null>(null);
  const duration = durationDays ?? (action === "extend_trial" || action === "shorten_trial" ? 7 : config?.trialDays ?? 0);

  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (saving) return;
    setError("");
    const form = new FormData(event.currentTarget);
    const reason = String(form.get("reason") ?? "").trim();
    if (!reason) { setError("Enter the reason for this change."); return; }
    const body: Record<string, string | number | boolean | null> = { action, reason };
    if (paid) {
      if (Date.parse(endAt + ":00+05:45") <= Date.parse(startAt + ":00+05:45")) { setError("End time must be later than start time."); return; }
      body.plan = plan; body.startAt = paidTermAnchor(sub, plan, action) ?? isoFromNepal(startAt); body.endAt = isoFromNepal(endAt);
      body.graceDays = Number(form.get("graceDays"));
      const amount = form.get("amount"); if (amount !== "" && amount != null) body.amount = Number(amount);
      const reference = String(form.get("reference") ?? "").trim(); if (reference) body.reference = reference;
    } else if (action === "grant_trial") {
      body.plan = plan; body.startAt = isoFromNepal(startAt); body.durationDays = duration;
    } else if (action === "extend_trial" || action === "shorten_trial") {
      if (action === "shorten_trial" && (!sub.trialEnd || Date.parse(sub.trialEnd) - duration * 86_400_000 <= Math.max(Date.now(), sub.trialStart ? Date.parse(sub.trialStart) : 0))) {
        setError("The shortened trial must still end in the future. Choose End trial now instead if needed."); return;
      }
      body.durationDays = duration;
    }
    else if (action === "set_quota") {
      body.galleryQuotaMb = useDefaultQuota ? null : Number(form.get("galleryQuotaMb")); body.galleryImageMaxMb = useDefaultQuota ? null : Number(form.get("galleryImageMaxMb"));
    } else if (action === "set_staff_addon") {
      body.staffAttendanceAddon = addonEnabled;
      if (addonEnabled) body.staffAttendanceSeats = addonSeats;
    }
    if (!(await confirm({ title: `${title} for ${schoolName}?`, message: paid
      ? "This changes the paid access dates and records any entered payment. Confirm payment has actually been received if recording a payment. It does not charge the school."
      : action === "end_trial" || action === "shorten_trial" || action === "cancel_scheduled"
        ? "This may immediately reduce access. Previously recorded data will be retained."
        : action === "set_quota" ? "Existing media is retained. If usage exceeds the new allowance, uploads will be blocked until space is available."
        : action === "set_staff_addon" ? "This records the school's add-on entitlement and seats; it does not charge the customer or create an Attend Xpress account automatically."
        : "Trials grant temporary feature access. The school's payment history remains unchanged.",
      confirmLabel: title, variant: ["end_trial","shorten_trial","cancel_scheduled"].includes(action) ? "warning" : "info",
    }))) return;
    setSaving(true);
    try { await api.put(path, body); toast.success("Subscription updated", { id: "school-subscription-updated" }); onSaved(); }
    catch (err) { setError(getErrorMessage(err, "Could not update subscription")); }
    finally { setSaving(false); }
  };
  return <form onSubmit={submit} className="mt-3 space-y-3 rounded-lg border border-teal-100 bg-teal-50/40 p-3">
    <h4 className="font-semibold text-slate-900">{title}</h4>
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    {(paid || action === "grant_trial") && <label className="block text-sm font-medium text-slate-700">Package
      <select className="input mt-1" value={plan} onChange={event => { const next = event.target.value as PaidPlan; setPlan(next); setDuration(null); if (paid) { const start = nepalInput(paidTermAnchor(sub, next, action)); setStart(start); if (period !== "custom") setEnd(periodAfter(start, period === "annual" ? 12 : 1)); } }} required>{(action === "grant_trial" ? ["STANDARD","PRO"] as const : PLANS).map(value => <option key={value} value={value}>{PLAN_LABELS[value]}</option>)}</select>
    </label>}
    {paid && <label className="block text-sm font-medium text-slate-700">Enrollment band (quote guidance)
      <select className="input mt-1" value={band} onChange={event => setBand(event.target.value as ReturnType<typeof quoteBand>)}>{PRICING_BANDS.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}<option value="custom">Above 1,000 · custom quote</option></select>
    </label>}
    {paid && <label className="block text-sm font-medium text-slate-700">Billing period
      <select className="input mt-1" value={period} onChange={event => { const value = event.target.value; setPeriod(value); if (value !== "custom") setEnd(periodAfter(startAt, value === "annual" ? 12 : 1)); }}><option value="monthly">Monthly</option><option value="annual">Annual</option><option value="custom">Custom dates</option></select>
    </label>}
    {(paid || action === "grant_trial") && <label className="block text-sm font-medium text-slate-700">Start (Nepal time)<input className="input mt-1" type="datetime-local" required disabled={paid && !!paidTermAnchor(sub, plan, action)} value={startAt} onChange={event => { setStart(event.target.value); if (paid && period !== "custom") setEnd(periodAfter(event.target.value, period === "annual" ? 12 : 1)); }}/></label>}
    {paid && paidTermAnchor(sub, plan, action) && <p className="text-sm text-teal-800">The paid term is anchored to your original period end; grace does not add extra paid days.</p>}
    {paid && !paidTermAnchor(sub, plan, action) && <p className="text-sm text-slate-600">Record the actual purchase/activation date. Converting a trial into a paid plan ends that free trial immediately.</p>}
    {paid && <>
      <label className="block text-sm font-medium text-slate-700">Paid until (Nepal time)<input className="input mt-1" type="datetime-local" required value={endAt} onChange={event => { setEnd(event.target.value); setPeriod("custom"); }}/></label>
      <label className="block text-sm font-medium text-slate-700">Grace period (days)<input className="input mt-1" type="number" name="graceDays" min={0} max={30} step={1} required defaultValue={graceDays}/></label>
      {suggestedAmount !== undefined && <p className="text-xs text-slate-600">Current published amount: {money(suggestedAmount)}. Confirm actual received amount, if any, below.</p>}
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="block text-sm font-medium text-slate-700">Amount received (NPR)<input className="input mt-1" type="number" step={1} min={0} name="amount" placeholder="Optional"/></label>
        <label className="block text-sm font-medium text-slate-700">Payment reference<input className="input mt-1" name="reference" maxLength={160} placeholder="Optional receipt/reference"/></label>
      </div>
    </>}
    {(action === "grant_trial" || action === "extend_trial" || action === "shorten_trial") && <label className="block text-sm font-medium text-slate-700">{action === "extend_trial" ? "Additional trial days" : action === "shorten_trial" ? "Days to subtract from trial" : "Trial duration (days)"}<input className="input mt-1" type="number" min={1} max={365} required step={1} value={duration || ""} onChange={event => setDuration(Number(event.target.value))}/>{action === "grant_trial" && config && <span className="mt-1 block text-xs font-normal text-slate-600">Configured default: {config.trialDays} days. You can override it for this school.</span>}</label>}
    {action === "set_quota" && <>
      <label className="flex gap-2 text-sm font-medium text-slate-700"><input type="checkbox" checked={useDefaultQuota} onChange={event => setUseDefaultQuota(event.target.checked)}/> Use default Pro media settings (remove custom limits)</label>
      {!useDefaultQuota && <>
      <label className="block text-sm font-medium text-slate-700">Shared media allowance (MiB)<input className="input mt-1" name="galleryQuotaMb" type="number" required min={0} max={10240} step={1} defaultValue={sub.galleryQuotaMb ?? 500}/></label>
      <label className="block text-sm font-medium text-slate-700">Maximum compressed image (MiB)<input className="input mt-1" type="number" name="galleryImageMaxMb" required min={1} max={15} step={1} defaultValue={sub.galleryImageMaxMb ?? 2}/></label></>}
    </>}
    {action === "set_staff_addon" && <>
      <label className="flex items-center gap-2 text-sm font-medium text-slate-700"><input type="checkbox" checked={addonEnabled} onChange={event => setAddonEnabled(event.target.checked)}/> Assign Attend Xpress staff attendance add-on</label>
      {addonEnabled && <><label className="block text-sm font-medium text-slate-700">Staff seats<input type="number" className="input mt-1" min={1} max={10000} step={1} required value={addonSeats} onChange={event => setAddonSeats(Number(event.target.value))}/></label><p className="text-xs text-slate-600">Indicative price: {money(500 + Math.max(0,addonSeats-25)*20)}/month or {money(5000 + Math.max(0,addonSeats-25)*200)}/year. Includes first 25 staff. Further provisioning is separate.</p></>}
      <p className="text-xs text-slate-600">Available on every active school plan. This does not configure the actual Attend Xpress integration.</p>
    </>}
    <label className="block text-sm font-medium text-slate-700">Reason / change note<textarea className="input mt-1" rows={2} name="reason" required maxLength={500} placeholder="e.g. Annual renewal confirmed"/></label>
    <div className="flex flex-wrap gap-2"><button className="btn-primary" type="submit" disabled={saving}>{saving ? "Saving…" : "Review and save"}</button><button type="button" className="btn-ghost" disabled={saving} onClick={onCancel}>Cancel</button></div>
  </form>;
}
