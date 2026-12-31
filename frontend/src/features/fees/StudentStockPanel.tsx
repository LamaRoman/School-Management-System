"use client";

import { useRef, useState, type FormEvent } from "react";
import useSWR, { useSWRConfig } from "swr";
import { Boxes, Plus, Trash2, RotateCcw } from "lucide-react";
import toast from "react-hot-toast";
import { api } from "@/lib/api";
import { getTodayBS, formatBSDateLong } from "@/lib/bsDate";
import { formatFeeAmount } from "@/lib/feeAmounts";

type Item = { id: string; code: string; name: string; unit: string | null; quantity: string };
type Row = { key: number; itemId: string; quantity: string; unitPrice: string; vatRate: string };
type ChargeLine = { id: string; item: { id: string; name: string; unit: string | null }; quantity: string; unitPrice: string; returns: { quantity: string }[]; studentCharge?: { feeCategoryId: string; amount: string; paid: string } };
type Issue = { id: string; linkedBalance: string; journal: { fiscalRef: string; postingDate: string }; lines: ChargeLine[] };
type IssuePage = { documents: Issue[]; nextBefore: number | null };
const row = (key: number): Row => ({ key, itemId: "", quantity: "1", unitPrice: "", vatRate: "" });
const money = (amount: number | string) => "Rs " + formatFeeAmount(Number(amount));
function quantityAvailable(line: ChargeLine) {
  const original = Math.round(Number(line.quantity) * 1000);
  return (original - line.returns.reduce((sum, returned) => sum + Math.round(Number(returned.quantity) * 1000), 0)) / 1000;
}
function linePaisa(line: Row): number | null {
  if (!/^\d{1,9}(?:\.\d{1,3})?$/.test(line.quantity) || !/^\d{1,11}(?:\.\d{1,2})?$/.test(line.unitPrice)
    || (line.vatRate && !/^\d{1,3}(?:\.\d{1,2})?$/.test(line.vatRate))) return null;
  const scaled = (value: string, decimals: number) => {
    const [whole, fraction = ""] = value.split(".");
    return BigInt(whole) * BigInt(10 ** decimals) + BigInt(fraction.padEnd(decimals, "0"));
  };
  const q = scaled(line.quantity, 3), p = scaled(line.unitPrice, 2), rate = line.vatRate ? scaled(line.vatRate, 2) : BigInt(0);
  if (q <= BigInt(0) || p <= BigInt(0) || rate > BigInt(10000) || (line.vatRate && rate <= BigInt(0))) return null;
  const subtotal = (q * p + BigInt(500)) / BigInt(1000);
  const tax = (subtotal * rate + BigInt(5000)) / BigInt(10000);
  const total = subtotal + tax;
  return total > BigInt(0) && total <= BigInt(50_000_000) ? Number(total) : null;
}

export function StudentStockPanel({ studentId, academicYearId, studentName, disabled, onChange }: {
  studentId: string; academicYearId: string; studentName: string; disabled: boolean; onChange: () => Promise<unknown>;
}) {
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<Row[]>([row(0)]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [history, setHistory] = useState<number[]>([]);
  const [returning, setReturning] = useState<{ doc: Issue; line: ChargeLine; mode:"RETURN"|"EXCHANGE" }>();
  const next = useRef(1);
  const pending = useRef(false);
  const request = useRef<{ signature: string; key: string } | null>(null);
  const { mutate } = useSWRConfig();
  const catalog = useSWR<{ items: Item[] }>(open ? "/inventory/catalog" : null);
  const scope = { studentId, academicYearId };
  const params = new URLSearchParams({ ...scope, ...(history.length ? { before: String(history[history.length - 1]) } : {}) });
  const issues = useSWR<IssuePage>(open ? "/inventory/student-issues?" + params : null);
  const items = catalog.data?.items ?? [];
  const totals = rows.map(linePaisa);
  const total = totals.reduce<number>((sum, value) => sum + (value ?? 0), 0);
  const valid = rows.every((line, index) => {
    const item = items.find(item => item.id === line.itemId);
    return item && totals[index] !== null && Number(line.quantity) <= Number(item.quantity);
  }) && new Set(rows.map(line => line.itemId)).size === rows.length;
  const setLine = (key: number, values: Partial<Row>) => setRows(previous => previous.map(r => r.key === key ? { ...r, ...values } : r));

  async function submit(path: string, payload: object, success: string) {
    if (pending.current || disabled) return;
    pending.current = true; setBusy(true); setError(""); setMessage("");
    const signature = JSON.stringify({ path, payload });
    if (request.current?.signature !== signature) request.current = { signature, key: crypto.randomUUID() };
    try {
      await api.post(path, { ...payload, requestKey: request.current.key });
      request.current = null;
      setMessage(success); toast.success(success);
      setReturning(undefined); setRows([row(next.current++)]); setHistory([]);
      await Promise.allSettled([catalog.mutate(), issues.mutate(), onChange(),
        mutate(key => typeof key === "string" && (key.startsWith("/inventory/documents") || key.startsWith("/inventory/settlement-options") || key.startsWith("/accounting/") || key.startsWith("/accountant-reports/")))]);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not record stock transaction.");
      await Promise.allSettled([catalog.mutate(), issues.mutate()]);
    } finally { pending.current = false; setBusy(false); }
  }

  function issue(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!valid) return setError("Choose distinct available stock items and valid quantities and selling prices.");
    const lines = rows.map(({ itemId, quantity, unitPrice, vatRate }) => ({ itemId, quantity, unitPrice, ...(vatRate ? { vatRate } : {}) }));
    void submit("/inventory/student-issues", { ...scope, lines }, "Stock issued and charges added to the student's account.");
  }

  function returnItem(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!returning) return;
    const form = new FormData(event.currentTarget);
    const reason = String(form.get("reason") ?? "").trim();
    const quantity = String(form.get("quantity") ?? "");
    const base={...scope,lines:[{originalLineId:returning.line.id,quantity}],reason};
    if(returning.mode==="EXCHANGE"){
      const replacement={itemId:String(form.get("replacementItem")),quantity:String(form.get("replacementQuantity")),unitPrice:String(form.get("replacementPrice")),vatRate:String(form.get("replacementVat")??"")};
      if(linePaisa({...replacement,key:0})===null)return setError("Enter a valid replacement quantity and price.");
      void submit("/inventory/student-issues/"+encodeURIComponent(returning.doc.id)+"/exchange",{...base,replacements:[{itemId:replacement.itemId,quantity:replacement.quantity,unitPrice:replacement.unitPrice,...(replacement.vatRate?{vatRate:replacement.vatRate}:{})}]},"Exchange recorded. Any paid credit goes toward the replacement; review the remaining balance.");
    }else void submit("/inventory/student-issues/"+encodeURIComponent(returning.doc.id)+"/returns",base,"Stock returned. Any already-paid amount is available as refund credit.");
  }

  return (
    <section className="card mb-4 p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div><h3 className="flex items-center gap-2 text-sm font-semibold text-primary"><Boxes size={19} aria-hidden /> Student stock items</h3>
          <p className="mt-1 text-xs text-slate-600">Issue, return or exchange stock and collect the charges with fees.</p></div>
        <button type="button" className="btn-outline text-sm" aria-expanded={open} disabled={busy || disabled} onClick={() => setOpen(!open)}>{open ? "Close stock items" : "Issue / return stock items"}</button>
      </div>
      {open && <div className="mt-4 space-y-4 border-t pt-4">
        <form className="space-y-3" onSubmit={issue}>
          <div className="flex flex-wrap items-baseline justify-between gap-2"><h4 className="font-semibold text-primary">Issue items to {studentName}</h4><span className="text-xs text-slate-600">{formatBSDateLong(getTodayBS())}</span></div>
          <p className="text-sm text-slate-600">Add requested items to the student’s fees. Stock becomes unavailable for other sales and a one-time charge appears below. If the parent changes their mind before taking or paying for an item, remove its unpaid charge from the fee list.</p>
          {catalog.error && <p role="alert" className="text-sm text-red-700">Could not load stock. <button type="button" className="underline" onClick={() => void catalog.mutate()}>Retry</button></p>}
          {rows.map((line, index) => <div key={line.key} className="grid gap-2 rounded-lg border border-slate-200 p-3 sm:grid-cols-[minmax(0,2fr)_1fr_1fr_0.8fr_auto] sm:items-end">
            <label className="label">Stock item {index + 1}<select required disabled={busy || disabled} className="input mt-1 w-full" value={line.itemId} onChange={e => setLine(line.key, { itemId: e.target.value })}>
              <option value="">Choose item</option>{items.map(item => <option value={item.id} key={item.id} disabled={Number(item.quantity) <= 0 || rows.some(r => r.key !== line.key && r.itemId === item.id)}>{item.name} · {item.quantity} {item.unit ?? ""} available</option>)}
            </select></label>
            <label className="label">Quantity<input required disabled={busy || disabled} className="input mt-1 w-full" type="number" min="0.001" step="0.001" value={line.quantity} onChange={e => setLine(line.key, { quantity: e.target.value })} /></label>
            <label className="label">Selling price (Rs)<input required disabled={busy || disabled} className="input mt-1 w-full" type="number" min="0.01" step="0.01" value={line.unitPrice} onChange={e => setLine(line.key, { unitPrice: e.target.value })} /></label>
            <label className="label">VAT % (if applicable)<input disabled={busy || disabled} className="input mt-1 w-full" type="number" min="0.01" max="100" step="0.01" value={line.vatRate} onChange={e => setLine(line.key, { vatRate: e.target.value })} /></label>
            <button type="button" aria-label={`Remove stock line ${index + 1}`} className="btn-outline" disabled={busy || disabled || rows.length <= 1} onClick={() => setRows(previous => previous.filter(r => r.key !== line.key))}><Trash2 size={16} /></button>
          </div>)}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button type="button" className="btn-outline text-sm" disabled={busy || disabled || rows.length >= 50} onClick={() => setRows(previous => [...previous, row(next.current++)])}><Plus size={16} /> Add item</button>
            <div className="flex flex-wrap items-center gap-3"><strong>Total {money(total / 100)}</strong><button className="btn-primary text-sm" disabled={busy || disabled || !valid || !catalog.data || !!catalog.error}>Issue stock &amp; add charges</button></div>
          </div>
        </form>
        {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
        {message && <p role="status" className="text-sm text-emerald-700">{message}</p>}
        <div className="space-y-2 border-t pt-3">
          <h4 className="font-semibold text-primary">Issued items</h4>
          {issues.error ? <p role="alert" className="text-sm text-red-700">Could not load issued items. <button type="button" className="underline" onClick={() => void issues.mutate()}>Retry</button></p> : !issues.data ? <p className="text-sm text-slate-600">Loading issued items…</p> : !issues.data.documents.length ? <p className="text-sm text-slate-600">No student stock issues yet.</p> :
            issues.data.documents.map(doc => <details key={doc.id} className="rounded-lg border p-3">
              <summary className="cursor-pointer text-sm font-semibold text-primary">{doc.journal.fiscalRef} · {formatBSDateLong(doc.journal.postingDate)} · Outstanding {money(doc.linkedBalance)}</summary>
              {doc.lines.map(line => <div key={line.id} className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t pt-2 text-sm">
                <div><span className="font-medium">{line.item.name} × {line.quantity}</span>
                  <span className="block text-xs text-slate-600">Current charge {money(line.studentCharge?.amount ?? 0)} · Paid {money(line.studentCharge?.paid ?? 0)} · Unreturned {quantityAvailable(line)}</span></div>
                {quantityAvailable(line) > 0 && <div className="flex gap-2"><button type="button" className="btn-outline text-xs" disabled={busy || disabled} onClick={() => setReturning({ doc, line, mode:"RETURN" })}><RotateCcw size={14} /> Return</button><button type="button" className="btn-outline text-xs" disabled={busy||disabled} onClick={()=>setReturning({doc,line,mode:"EXCHANGE"})}>Exchange</button></div>}
              </div>)}
            </details>)}
          {(history.length > 0 || issues.data?.nextBefore) && <div className="flex gap-2">
            <button type="button" className="btn-outline text-xs" disabled={!history.length} onClick={() => setHistory(history.slice(0,-1))}>Newer</button>
            <button type="button" className="btn-outline text-xs" disabled={!issues.data?.nextBefore} onClick={() => setHistory([...history, issues.data!.nextBefore!])}>Older</button>
          </div>}
          {returning && <form key={returning.line.id+returning.mode} className="space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-3" onSubmit={returnItem}>
            <h4 className="font-semibold">{returning.mode==="EXCHANGE"?"Exchange":"Return"} {returning.line.item.name}</h4>
            <p className="text-xs text-slate-600">{returning.mode==="EXCHANGE"?"The old item is returned and replacement issued together. Any paid amount is applied to the replacement; a surplus is kept as refundable credit.":"Unpaid amounts reduce the outstanding fee. Amounts already paid become student refund credit. The original receipt stays intact."}</p>
            <div className="grid gap-2 sm:grid-cols-2">
              <label className="label">Return quantity<input name="quantity" type="number" required min="0.001" max={quantityAvailable(returning.line)} step="0.001" className="input mt-1 w-full" /></label>
              <label className="label">Reason<input name="reason" required maxLength={250} className="input mt-1 w-full" /></label>
            </div>
            {returning.mode==="EXCHANGE"&&<div className="grid gap-2 sm:grid-cols-2">
              <label className="label">Replacement item<select name="replacementItem" required className="input mt-1 w-full"><option value="">Choose replacement</option>{items.map(item=><option key={item.id} value={item.id} disabled={Number(item.quantity)<=0&&item.id!==returning.line.item.id}>{item.name} · {item.quantity} available</option>)}</select></label>
              <label className="label">Replacement quantity<input name="replacementQuantity" type="number" required min="0.001" step="0.001" defaultValue="1" className="input mt-1 w-full"/></label>
              <label className="label">Replacement selling price (Rs)<input name="replacementPrice" type="number" required min="0.01" step="0.01" className="input mt-1 w-full"/></label>
              <label className="label">VAT % (if applicable)<input name="replacementVat" type="number" min="0.01" max="100" step="0.01" className="input mt-1 w-full"/></label>
            </div>}
            <div className="flex gap-2"><button className="btn-primary text-sm" disabled={busy || disabled}>{returning.mode==="EXCHANGE"?"Record exchange":"Record return"}</button><button type="button" className="btn-outline text-sm" disabled={busy} onClick={() => setReturning(undefined)}>Cancel</button></div>
          </form>}
        </div>
      </div>}
    </section>
  );
}
