"use client";

import { useState, type FormEvent } from "react";
import useSWR from "swr";
import BSDatePicker from "@/components/ui/BSDatePicker";
import { api } from "@/lib/api";
import { formatBSDateLong, getTodayBS } from "@/lib/bsDate";
import { formatMoney } from "./presentation";

interface StatementMatch {
  id: string;
  statementReference: string;
  statementDate: string;
  amount: string;
  bankLedger: { code: string; name: string };
  journal: { feeReceiptNumber: string; postingDate: string };
  receiptCorrected?: boolean;
}

const endpoint = "/accounting/bank-reconciliation";

export function BankReconciliation({ readOnly }: { readOnly: boolean }) {
  const matches = useSWR<StatementMatch[]>(endpoint);
  const [statementDate, setStatementDate] = useState(getTodayBS);
  const [statementReference, setStatementReference] = useState("");
  const [amount, setAmount] = useState("");
  const [feeReceiptNumber, setFeeReceiptNumber] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [confirmation, setConfirmation] = useState("");

  async function matchDeposit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (readOnly || saving) return;
    setSaving(true);
    setError("");
    setConfirmation("");
    try {
      const match = await api.post<StatementMatch>(endpoint, {
        statementDate, statementReference, amount, feeReceiptNumber,
      });
      setConfirmation(`Matched ${match.statementReference} to receipt ${match.journal.feeReceiptNumber}.`);
      setStatementReference("");
      setAmount("");
      setFeeReceiptNumber("");
      void matches.mutate();
    } catch (error) {
      setError(error instanceof Error ? error.message : "Could not match this deposit.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="card space-y-5 p-4 sm:p-6" aria-labelledby="bank-reconciliation-title">
      <div>
        <h2 id="bank-reconciliation-title" className="text-lg font-bold text-primary">Bank Reconciliation</h2>
        <p className="mt-1 text-sm text-slate-600">Match a statement deposit to a fee receipt already posted to Bank. The match confirms the existing deposit in your books.</p>
      </div>
      {!readOnly && (
        <form onSubmit={matchDeposit} className="space-y-3">
          <fieldset disabled={saving} className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <BSDatePicker label="Statement date (BS)" value={statementDate} onChange={setStatementDate} disableFuture required />
            <label className="block">
              <span className="label">Bank transaction reference</span>
              <input value={statementReference} onChange={event => setStatementReference(event.target.value)}
                className="input" maxLength={120} required />
            </label>
            <label className="block">
              <span className="label">Deposit amount (Rs)</span>
              <input value={amount} onChange={event => setAmount(event.target.value)} inputMode="decimal"
                className="input" pattern="[0-9]{1,14}(\.[0-9]{1,2})?" maxLength={17} required />
            </label>
            <label className="block">
              <span className="label">Fee receipt number</span>
              <input value={feeReceiptNumber} onChange={event => setFeeReceiptNumber(event.target.value)}
                className="input" maxLength={100} required />
            </label>
          </fieldset>
          <button className="btn-primary" type="submit" disabled={saving}>{saving ? "Matching…" : "Match Deposit"}</button>
          {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
          {confirmation && <p role="status" className="text-sm text-emerald-700">{confirmation}</p>}
        </form>
      )}
      <div>
        <h3 className="mb-2 font-semibold text-primary">Recent Matches</h3>
        {matches.error && <p role="alert" className="text-sm text-red-700">
          Could not load matches. <button type="button" className="underline" onClick={() => void matches.mutate()}>Retry</button>
        </p>}
        {!matches.data && !matches.error && <p role="status" className="text-sm text-slate-600">Loading matches…</p>}
        {matches.data?.length === 0 && <p className="text-sm text-slate-600">No statement deposits have been matched yet.</p>}
        {Boolean(matches.data?.length) && (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr className="table-header text-left">
                <th className="px-3 py-2">Statement Date</th>
                <th className="px-3 py-2">Bank Reference</th>
                <th className="px-3 py-2">Bank Ledger</th>
                <th className="px-3 py-2">Fee Receipt</th>
                <th className="px-3 py-2 text-right">Amount</th>
              </tr></thead>
              <tbody>{matches.data?.map(match => (
                <tr key={match.id} className="border-b border-slate-100">
                  <td className="whitespace-nowrap px-3 py-2">{formatBSDateLong(match.statementDate)}</td>
                  <td className="px-3 py-2 font-medium break-all">{match.statementReference}</td>
                  <td className="px-3 py-2">{match.bankLedger.name}</td>
                  <td className="px-3 py-2">
                    <span className="whitespace-nowrap">{match.journal.feeReceiptNumber}</span>
                    {match.receiptCorrected && <span className="block text-xs text-amber-800">Receipt corrected</span>}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{formatMoney(match.amount)}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
}
