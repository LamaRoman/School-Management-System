"use client";

import { useState } from "react";
import useSWR from "swr";
import { Mail, RotateCw } from "lucide-react";
import DataState from "@/components/ui/DataState";
import { formatDate } from "./subscriptionTypes";

type Reminder = {
  id: string; kind: string; recipient: string; periodEnd: string; status: string;
  attempts: number; sentAt: string | null; createdAt: string; updatedAt: string;
};
type HistoryPage = { reminders: Reminder[]; page: number; pageSize: number; total: number; totalPages: number;
  sendingEnabled: boolean; deliveryConfigured: boolean };
const KIND_LABELS: Record<string, string> = {
  PRE_EXPIRY: "Payment reminder (7 days before expiry)", GRACE_NEAR_END: "Grace period ending soon (2 days before)",
  GRACE_END: "Grace period ended", TRIAL_NEAR_END: "Trial ending soon", TRIAL_END: "Trial ended",
};
const STATUSES: Record<string, { label: string; style: string }> = {
  SENT: { label: "Accepted by email provider", style: "bg-teal-50 text-teal-900" },
  PENDING: { label: "Pending / retry not confirmed", style: "bg-amber-50 text-amber-900" },
  CLAIMED: { label: "Processing / confirmation pending", style: "bg-slate-100 text-slate-700" },
  SKIPPED: { label: "Skipped", style: "bg-slate-100 text-slate-700" },
  FAILED: { label: "Failed", style: "bg-red-50 text-red-800" },
};

/** Super Admin only; load recipient data when the section is explicitly opened. */
export default function SubscriptionReminderHistory({ schoolId }: { schoolId: string }) {
  const [open, setOpen] = useState(false);
  const [page, setPage] = useState(1);
  const { data, error, mutate, isValidating } = useSWR<HistoryPage>(open
    ? `/super-admin/schools/${encodeURIComponent(schoolId)}/subscription/reminders?page=${page}&pageSize=20`
    : null, { revalidateOnFocus: false });
  const first = data?.total ? (page - 1) * data.pageSize + 1 : 0;
  const last = data ? Math.min(page * data.pageSize, data.total) : 0;
  return <details className="mt-4" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary className="cursor-pointer text-sm font-semibold text-slate-800"><Mail size={15} aria-hidden="true" className="mr-1 inline"/> Email reminder history{data ? ` (${data.total})` : ""}</summary>
    {open && <div className="mt-2 rounded-lg border border-slate-200 p-3 text-sm">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <p className="text-xs leading-relaxed text-slate-600">Reminder emails go to the school's registered contact and active school admin accounts. “Accepted by email provider” confirms submission, not inbox delivery or that the message was read.</p>
        <button type="button" className="btn-outline shrink-0" onClick={() => void mutate()} disabled={isValidating}><RotateCw size={15} aria-hidden="true"/> Refresh</button>
      </div>
      {data && (!data.sendingEnabled || !data.deliveryConfigured) && <p className="mt-2 rounded-lg bg-amber-50 p-2 text-xs font-medium text-amber-900" role="status">{!data.sendingEnabled ? "Automatic reminder sending is disabled in this environment." : "Automatic reminders are enabled, but email delivery configuration is incomplete."}</p>}
      {data?.sendingEnabled && data.deliveryConfigured && <p className="mt-2 text-xs font-medium text-teal-800">Automatic reminder sending is enabled and email configuration is present.</p>}
      {error ? <DataState kind="error" title="Could not load reminder history" detail="Please retry to check the latest records." retry={() => void mutate()}/> : !data ? <DataState kind="loading" title="Loading reminder history…" /> : !data.reminders.length ?
        <DataState kind="empty" title="No reminders recorded on this page" detail={data.total ? "Return to an earlier page." : "No subscription reminder attempts have been recorded for this school."}/> :
        <ul className="mt-3 divide-y divide-slate-100 rounded-lg border border-slate-200">{data.reminders.map(row => {
          const status = STATUSES[row.status] ?? { label: "Unknown status", style: "bg-slate-100 text-slate-700" };
          return <li key={row.id} className="space-y-2 p-3">
            <div className="flex flex-wrap items-start justify-between gap-2"><h4 className="font-semibold text-slate-900">{KIND_LABELS[row.kind] ?? "Subscription reminder"}</h4><span className={`rounded-full px-2 py-1 text-xs font-semibold ${status.style}`}>{status.label}</span></div>
            <p className="break-all text-slate-800"><span className="text-xs font-medium text-slate-600">Recipient: </span>{row.recipient}</p>
            <dl className="grid gap-2 text-xs sm:grid-cols-2">
              <div><dt className="text-slate-600">{row.kind.startsWith("TRIAL_") ? "Trial ends" : "Paid period ends"}</dt><dd className="font-medium text-slate-800">{formatDate(row.periodEnd)}</dd></div>
              <div><dt className="text-slate-600">Attempts</dt><dd className="font-medium text-slate-800">{row.attempts}</dd></div>
              <div><dt className="text-slate-600">Recorded</dt><dd className="font-medium text-slate-800">{formatDate(row.createdAt)}</dd></div>
              <div><dt className="text-slate-600">Last updated</dt><dd className="font-medium text-slate-800">{formatDate(row.updatedAt)}</dd></div>
              {row.sentAt && <div><dt className="text-slate-600">Provider accepted at</dt><dd className="font-medium text-slate-800">{formatDate(row.sentAt)}</dd></div>}
            </dl>
          </li>;
        })}</ul>}
      {data && data.total > data.pageSize && <nav className="mt-3 flex flex-wrap items-center justify-between gap-2" aria-label="Email reminder history pages"><span className="text-xs text-slate-600">{page > data.totalPages ? `Page ${page} of ${data.totalPages}` : `${first}–${last} of ${data.total}`}</span><div className="flex gap-2"><button type="button" className="btn-outline" disabled={page <= 1 || isValidating} onClick={() => setPage(p => Math.max(1, p - 1))}>Previous</button><button type="button" className="btn-outline" disabled={page >= data.totalPages || isValidating} onClick={() => setPage(p => p + 1)}>Next</button></div></nav>}
      <p className="mt-2 text-xs text-slate-500">All times in Nepal time. Pending attempts may be skipped if a renewal or entitlement change makes the reminder no longer due.</p>
    </div>}
  </details>;
}
