"use client";

import Link from "next/link";
import { useState } from "react";
import useSWR, { useSWRConfig } from "swr";
import { api } from "@/lib/api";
import { BS_MONTH_NAMES, formatBSDateLong, getTodayBSParts } from "@/lib/bsDate";
import type { AcademicYear } from "@/hooks/useReferenceData";
import { FeeReceiptParties, type ReceiptParties } from "./FeeReceiptParties";
import { formatMoney, voucherReference } from "./presentation";

interface LinkedFeeReceipt extends ReceiptParties { paymentDate: string }

interface Preview {
  closed: boolean;
  automaticEnabled?:boolean;
  automaticFrom?:string|null;
  periodEnd: string;
  postingDate: string;
  total: string;
  recognized: string;
  legacyTotal: string;
  futureReceiptTotal: string;
  categories: { feeCategoryId: string; name: string; amount: string }[];
  receiptNumbers: string[];
  receiptParties?: Record<string, LinkedFeeReceipt>;
  vouchers: { number: number; postingDate: string; receipts: string[] }[];
  fingerprint: string;
}

const endpoint = "/accounting/fee-recognition";

function LinkedReceiptRows({ numbers, parties }: { numbers: string[]; parties?: Record<string, LinkedFeeReceipt> }) {
  return (
    <ul className="mt-2 divide-y divide-slate-200 rounded border border-slate-200">
      {numbers.map(number => {
        const receipt = parties?.[number];
        return (
          <li key={number} className="space-y-1 px-3 py-2">
            <Link href={`/accountant/receipts?receipt=${encodeURIComponent(number)}`} className="break-all font-medium text-blue-700 hover:underline">
              {number}
            </Link>
            {receipt && <FeeReceiptParties parties={receipt} />}
            {receipt?.paymentDate && <p className="text-sm text-slate-600">Paid on: <strong className="font-medium text-primary">
              {formatBSDateLong(receipt.paymentDate)}
            </strong></p>}
          </li>
        );
      })}
    </ul>
  );
}

export function FeeRecognition({ readOnly }: { readOnly: boolean }) {
  const years = useSWR<AcademicYear[]>("/academic-years");
  const [yearId, setYearId] = useState("");
  const [month, setMonth] = useState(() => BS_MONTH_NAMES[(getTodayBSParts().month + 10) % 12]);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const { mutate } = useSWRConfig();
  const today = getTodayBSParts();
  const defaultYear = String(today.year - (today.month === 1 ? 1 : 0));
  const selectedYear = yearId || years.data?.find(year => year.yearBS === defaultYear)?.id
    || years.data?.find(year => year.isActive)?.id || years.data?.[0]?.id || "";
  const query = new URLSearchParams({ academicYearId: selectedYear, month });
  const preview = useSWR<Preview>(selectedYear ? `${endpoint}?${query}` : null);
  const data = preview.data;

  async function post() {
    if (!data?.closed || data.total === "0.00" || saving) return;
    setSaving(true);
    setNotice("");
    setError("");
    try {
      const journal = await api.post<{ kind: "JOURNAL"; number: number }>(endpoint, {
        academicYearId: selectedYear, month, fingerprint: data.fingerprint,
      });
      setNotice(`Posted ${voucherReference(journal)} for ${month}.`);
      void mutate(key => typeof key === "string" && key.startsWith("/accounting/"));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not recognize fees.");
      void preview.mutate();
    } finally {
      setSaving(false);
    }
  }

  function resetMessages() {
    setError("");
    setNotice("");
  }

  return (
    <section className="card space-y-4 p-4 sm:p-6">
      <h2 className="text-lg font-bold text-primary">Fee Income Recognition</h2>
      <p className="text-sm text-slate-600">Monthly tuition and other monthly fees are transferred from Fee Receipts Clearing to income after the month closes. The original payment is not collected again.</p>
      {years.error ? <p role="alert" className="text-sm text-red-700">Could not load academic years. <button className="underline" onClick={() => void years.mutate()}>Retry</button></p>
        : years.isLoading ? <p role="status" className="text-sm text-slate-600">Loading academic years…</p>
        : !selectedYear ? <p className="text-sm text-slate-600">Set up an academic year to view fee recognition.</p>
        : <div className="grid max-w-lg gap-3 sm:grid-cols-2">
          <label className="label">Academic year<select className="input mt-1" value={selectedYear} disabled={saving} onChange={event => {
            setYearId(event.target.value);
            resetMessages();
          }}>{years.data?.map(year => <option key={year.id} value={year.id}>{year.yearBS}</option>)}</select></label>
          <label className="label">Fee month<select className="input mt-1" value={month} disabled={saving} onChange={event => {
            setMonth(event.target.value);
            resetMessages();
          }}>{BS_MONTH_NAMES.map(name => <option key={name}>{name}</option>)}</select></label>
        </div>}
      {preview.isLoading && <p role="status" className="text-sm text-slate-600">Loading fee receipts…</p>}
      {preview.error && <p role="alert" className="text-sm text-red-700">{preview.error.message} <button className="underline" onClick={() => void preview.mutate()}>Retry</button></p>}
      {data && (
        <>
          {data.automaticEnabled ? <p className="rounded-lg bg-teal-50 p-3 text-sm text-teal-900"><strong>Automatic recognition enabled.</strong> The system posts eligible monthly collections after month-end and catches up on late payments. Effective from {data.automaticFrom} B.S. Older entries before this date are not automatically changed.</p>:<p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">Automatic recognition is not enabled in this environment. Existing manual review remains available.</p>}
          {!data.closed && <p className="rounded bg-amber-50 p-3 text-sm text-amber-900">Posting opens after {formatBSDateLong(data.periodEnd)}.</p>}
          <dl className="grid max-w-lg grid-cols-2 gap-3 text-sm">
            <div><dt className="text-slate-600">Collected to recognize</dt><dd className="font-semibold">{formatMoney(data.total)}</dd></div>
            <div><dt className="text-slate-600">Already recognized</dt><dd className="font-semibold">{formatMoney(data.recognized)}</dd></div>
          </dl>
          {data.categories.length > 0 && (
            <div className="max-w-lg space-y-2 text-sm">
              <dl className="divide-y rounded border border-slate-200">
                {data.categories.map(category => <div key={category.feeCategoryId} className="flex justify-between gap-2 px-3 py-2">
                  <dt>{category.name}</dt><dd className="font-medium">{formatMoney(category.amount)}</dd>
                </div>)}
              </dl>
              <details>
                <summary className="cursor-pointer text-primary">{data.receiptNumbers.length} linked {data.receiptNumbers.length === 1 ? "receipt" : "receipts"}</summary>
                <LinkedReceiptRows numbers={data.receiptNumbers} parties={data.receiptParties} />
              </details>
            </div>
          )}
          {data.vouchers.length > 0 && <ul className="space-y-2 text-sm">
            {data.vouchers.map(voucher => <li key={voucher.number}>
              <details>
                <summary className="cursor-pointer font-medium text-primary">
                  {voucherReference({ ...voucher, kind: "JOURNAL" })} · {formatBSDateLong(voucher.postingDate)}
                </summary>
                <LinkedReceiptRows numbers={voucher.receipts} parties={data.receiptParties} />
              </details>
            </li>)}
          </ul>}
          {data.legacyTotal !== "0.00" && <p className="text-sm text-amber-900">{formatMoney(data.legacyTotal)} has no linked accounting receipt and needs separate review.</p>}
          {data.futureReceiptTotal !== "0.00" && <p className="text-sm text-slate-600">{formatMoney(data.futureReceiptTotal)} is on receipts dated after today.</p>}
          {data.automaticEnabled&&data.closed&&data.total!=="0.00"&&<p className="text-sm text-slate-600">Eligible receipts are picked up automatically. If an amount remains after the next sweep, review the clearing balance or any pre-activation entries.</p>}
          {!readOnly && data.closed && data.total !== "0.00" && (!data.automaticEnabled || (data.automaticFrom&&data.periodEnd<data.automaticFrom)) && (
            <div className="flex flex-wrap items-center gap-3">
              <button type="button" className="btn-primary text-sm" disabled={saving || preview.isValidating || Boolean(preview.error)} onClick={() => void post()}>
                {saving ? "Posting…" : "Post Fee Income"}
              </button>
              <p className="text-sm text-slate-600">Posting date {formatBSDateLong(data.postingDate)}</p>
            </div>
          )}
        </>
      )}
      {notice && <p role="status" className="text-sm text-emerald-800">{notice}</p>}
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    </section>
  );
}
