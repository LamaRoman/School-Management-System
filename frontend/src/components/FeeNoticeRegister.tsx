"use client";

import { useState } from "react";
import useSWR, { useSWRConfig } from "swr";
import useSWRInfinite from "swr/infinite";
import toast from "react-hot-toast";
import { api } from "@/lib/api";
import { BS_MONTH_NAMES } from "@/lib/bsDate";
import { formatFeeAmount } from "@/lib/feeAmounts";
import { printInvoice } from "@/lib/feePrintUtils";
import BSDatePicker from "@/components/ui/BSDatePicker";
import { useConfirm } from "@/components/ui/ConfirmDialog";

interface Grade { id: string; name: string; sections?: { id: string; name: string }[] }
interface Snapshot {
  student: { name: string; className: string; section: string };
  school: { name: string }; noticeDate: string; grandTotal: number;
}
interface Notice {
  id: string; reference: string; version: number; month: string; snapshot: Snapshot;
  status: string; overdue: boolean; dueDate: string | null; remaining: number | null;
}
interface Page { rows: Notice[]; next: string | null }
interface History {
  issuedAt: string; issuedBy: string;
  history: { version: number; actorId: string; createdAt: string; reason: string; action: string; snapshot: Snapshot }[];
  payments: { receiptNumber: string; noticeVersion: number | null; amount: number; paymentDate: string; deletedAt: string | null; externalReceipt: string | null }[];
}

function saveRegister(rows: Notice[]) {
  const data = [
    ["Reference", "Version", "Student", "Class", "Section", "Month", "Notice date BS", "Due BS", "Amount", "Remaining", "Status", "Overdue"],
    ...rows.map(n => [n.reference, n.version, n.snapshot.student.name, n.snapshot.student.className, n.snapshot.student.section,
      n.month, n.snapshot.noticeDate, n.dueDate, n.snapshot.grandTotal, n.remaining, n.status, n.overdue ? "Yes" : "No"]),
  ];
  const csv = data.map(row => row.map(cell => {
    const value = String(cell ?? "");
    return '"' + (/^\s*[=+@-]/.test(value) ? "'" : "") + value.replaceAll('"', '""') + '"';
  }).join(",")).join("\r\n");
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8" }));
  link.download = "fee-notices.csv";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}

async function share(n: Notice) {
  const text = [n.snapshot.school.name, "Monthly fee notice " + n.reference + " · v" + n.version,
    n.snapshot.student.name + " · " + n.month,
    "Outstanding Rs " + formatFeeAmount(n.remaining ?? 0),
    n.dueDate && "Due " + n.dueDate + " BS", "Payment information only. This is not proof of payment."].filter(Boolean).join("\n");
  try {
    if (navigator.share) await navigator.share({ title: "Monthly fee notice", text });
    else { await navigator.clipboard.writeText(text); toast.success("Notice text copied. Check the guardian before sending."); }
  } catch (error) {
    if (!(error instanceof Error && error.name === "AbortError")) toast.error("Could not share this notice.");
  }
}

function Details({ notice, readOnly, refresh }: { notice: Notice; readOnly: boolean; refresh: () => Promise<unknown> }) {
  const [reason, setReason] = useState("");
  const [due, setDue] = useState(notice.dueDate ?? "");
  const [pending, setPending] = useState(false);
  const confirm = useConfirm();
  const { mutate } = useSWRConfig();
  const { data, error } = useSWR<History>("/fees/notices/" + notice.id + "/history?version=" + notice.version + "&state=" + notice.status);
  async function change(action: "CANCEL" | "REVISE") {
    if (!reason.trim() || pending) return;
    if (!await confirm({ title: (action === "CANCEL" ? "Cancel " : "Revise ") + notice.reference + "?",
      message: action === "CANCEL" ? "This permanently closes this notice. Fees and payments stay on the ledger."
        : "Recalculate this notice from current fees and keep the previous version in history.",
      confirmLabel: action === "CANCEL" ? "Cancel notice" : "Save revision" })) return;
    setPending(true);
    try {
      await api.post("/fees/notices/" + notice.id + "/change", { reason, action, version: notice.version, dueDate: due || undefined });
      toast.success("Notice updated.");
      await Promise.all([refresh(), mutate(key => typeof key === "string" && key.startsWith("/fees/notices?studentId="))]);
    } catch (err) { toast.error(err instanceof Error ? err.message : "Could not update notice."); }
    finally { setPending(false); }
  }
  return <div className="space-y-3 rounded-lg bg-slate-50 p-4 text-sm">
    <h3 className="font-semibold">{notice.reference} · Payment and version history</h3>
    {error && <p role="alert">History unavailable.</p>}
    {data && <>
      <p>Issued {new Date(data.issuedAt).toLocaleString()} by {data.issuedBy}</p>
      {data.payments.map((p, i) => <p key={i}>{p.paymentDate} · {p.receiptNumber} · v{p.noticeVersion ?? 1} · Rs {formatFeeAmount(p.amount)} {p.externalReceipt && " · External " + p.externalReceipt} {p.deletedAt && " · Reversed"}</p>)}
      {data.history.map(h => <div key={h.version}>v{h.version} · {h.action === "CANCEL" ? "Cancelled" : "Superseded"} · {new Date(h.createdAt).toLocaleString()} · {h.actorId} · {h.reason}{" "}
        <button className="underline" onClick={() => printInvoice({ ...h.snapshot, archive: h.action === "CANCEL" ? "Cancelled" : "Superseded" })}>View archived copy</button>
      </div>)}
    </>}
    {!readOnly && notice.status !== "Cancelled" && <>
      <div className="grid gap-3 sm:grid-cols-2">
        <label>Reason for revision or cancellation<input className="input mt-1 w-full" maxLength={500} value={reason} onChange={e => setReason(e.target.value)} /></label>
        <BSDatePicker label="Revised due date (BS)" value={due} onChange={setDue} />
      </div>
      <div className="flex gap-3">
        <button className="btn-outline" disabled={pending || !reason.trim()} onClick={() => change("REVISE")}>Revise notice</button>
        <button className="btn-outline text-red-700" disabled={pending || !reason.trim()} onClick={() => change("CANCEL")}>Cancel notice</button>
      </div>
    </>}
  </div>;
}

export default function FeeNoticeRegister({ year, grades, readOnly }: { year: string; grades: Grade[]; readOnly: boolean }) {
  const [grade, setGrade] = useState("");
  const [status, setStatus] = useState("");
  const [date, setDate] = useState("");
  const [filters, setFilters] = useState("");
  const [open, setOpen] = useState("");
  const { data, size, setSize, mutate, error, isValidating } = useSWRInfinite<Page>(
    (index, previous: Page | null) => index && !previous?.next ? null :
      "/fees/notices?register=1&academicYearId=" + encodeURIComponent(year) + "&" + filters +
        (previous?.next ? "&before=" + encodeURIComponent(previous.next) : ""),
    (path: string) => api.get<Page>(path)
  );
  const rows = (data ?? []).flatMap(p => p.rows).filter(n => !status || (status === "Overdue" ? n.overdue : n.status === status));
  const next = data?.at(-1)?.next;
  return <div className="space-y-4">
    <form className="card grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-4" onSubmit={event => {
      event.preventDefault();
      const query = new URLSearchParams();
      new FormData(event.currentTarget).forEach((v, k) => { if (String(v).trim()) query.set(k, String(v).trim()); });
      if (date) query.set("noticeDate", date);
      setOpen(""); setFilters(query.toString());
    }}>
      <label className="label">Student<input name="name" className="input w-full" /></label>
      <label className="label">Reference<input name="reference" className="input w-full" /></label>
      <label className="label">Class<select name="gradeId" className="input w-full" value={grade} onChange={e => setGrade(e.target.value)}>
        <option value="">All classes</option>{grades.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}</select></label>
      <label className="label">Section<select key={grade} name="sectionId" className="input w-full">
        <option value="">All sections</option>{grades.find(g => g.id === grade)?.sections?.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
      <label className="label">Month<select name="month" className="input w-full"><option value="">All months</option>{BS_MONTH_NAMES.map(m => <option key={m}>{m}</option>)}</select></label>
      <BSDatePicker label="Notice date (BS)" value={date} onChange={setDate} />
      <label className="label">Status<select className="input w-full" value={status} onChange={e => setStatus(e.target.value)}>
        <option value="">All</option>{["Outstanding", "Partial", "Settled", "Overdue", "Cancelled"].map(s => <option key={s}>{s}</option>)}</select></label>
      <button className="btn-primary self-end">Apply filters</button>
    </form>
    <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
      <p>Notices can include the same arrears. Use the fee ledger for totals.</p>
      <button className="btn-outline" disabled={!rows.length} onClick={() => saveRegister(rows)}>Export {rows.length} visible rows</button>
    </div>
    {error && <p role="alert">Unable to load notices. <button onClick={() => mutate()}>Retry</button></p>}
    {rows.map(n => <section key={n.id} className="card space-y-3 p-4">
      <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
        <div><h3 className="font-semibold text-primary">{n.snapshot.student.name} · {n.snapshot.student.className} {n.snapshot.student.section}</h3>
          <p>{n.reference} · v{n.version} · {n.month} · {n.snapshot.noticeDate}</p></div>
        <div>Issued Rs {formatFeeAmount(n.snapshot.grandTotal)}<br />{n.remaining !== null && "Balance Rs " + formatFeeAmount(n.remaining)}</div>
        <div className={n.overdue ? "text-red-700" : "text-primary"}>{n.status}{n.overdue && " · Overdue"}<br />{n.dueDate && "Due " + n.dueDate}</div>
        <div className="flex gap-3">
          <button className="underline" onClick={() => setOpen(open === n.id ? "" : n.id)}>History</button>
          {n.status !== "Cancelled" && <button className="underline" onClick={() => printInvoice(n.snapshot)}>Reprint</button>}
          {!readOnly && !!n.remaining && <button className="underline" onClick={() => share(n)}>Share notice</button>}
        </div>
      </div>
      {open === n.id && <Details key={n.version + n.status} notice={n} readOnly={readOnly} refresh={mutate} />}
    </section>)}
    {isValidating ? <p>Loading notices…</p> : next ? <button className="btn-outline" onClick={() => setSize(size + 1)}>Load more notices</button> :
      !error && !rows.length && <p>No matching notices.</p>}
  </div>;
}
