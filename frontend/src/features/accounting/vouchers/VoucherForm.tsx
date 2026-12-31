import { useRef, useState, type FormEvent } from "react";
import useSWR from "swr";
import useSWRInfinite from "swr/infinite";
import { Plus, Trash2 } from "lucide-react";
import BSDatePicker from "@/components/ui/BSDatePicker";
import { api } from "@/lib/api";
import { formatBSDateLong, getTodayBS } from "@/lib/bsDate";
import { errorMessage, formatMoney, signedMoney, manualVoucherTypes as types, voucherReference } from "../presentation";
import { groups, isLiquid, type Ledger } from "../ledgers";
import type { Kind } from "../AccountingNavigation";
import { JournalLines, type Journal } from "./JournalLines";

function amountInPaisa(value: string) {
  if (!/^\d{1,14}(?:\.\d{1,2})?$/.test(value)) return null;
  const [whole, fraction = ""] = value.split(".");
  return BigInt(whole) * BigInt(100) + BigInt(fraction.padEnd(2, "0"));
}

function formatPaisa(paisa: bigint) {
  return formatMoney(`${paisa / BigInt(100)}.${String(paisa % BigInt(100)).padStart(2, "0")}`);
}

function LedgerSelect({ ledgers, value, onChange }: { ledgers: Ledger[]; value: string; onChange: (id: string) => void }) {
  return (
    <select className="input mt-1 w-full" required value={value} onChange={event => onChange(event.target.value)}>
      <option value="">Select a ledger</option>
      {ledgers.map(ledger => <option key={ledger.id} value={ledger.id}>{ledger.name} · {groups[ledger.group]}</option>)}
    </select>
  );
}

interface SettlementOption {
  id: string;
  kind: "PURCHASE" | "SALE";
  fiscalRef: string;
  externalRef: string | null;
  postingDate: string;
  minimumPostingDate: string;
  total: string;
  outstanding: string;
  isRefund: boolean;
}
interface SettlementPage { documents: SettlementOption[]; nextBefore: number | null }
const partyGroups = ["SUNDRY_CREDITORS", "SUNDRY_DEBTORS", "CURRENT_LIABILITIES", "CURRENT_ASSETS"];
const onAccount = "on-account";

interface DraftLine {
  key: number;
  ledgerId: string;
  side: "debit" | "credit";
  amount: string;
}

const emptyLines: DraftLine[] = [
  { key: 0, ledgerId: "", side: "debit", amount: "" },
  { key: 1, ledgerId: "", side: "credit", amount: "" },
];

export function VoucherForm({ ledgers, onPost, initialKind = "PAYMENT", billWiseEnabled }: {
  ledgers: Ledger[]; onPost: () => void; initialKind?: Kind; billWiseEnabled: boolean;
}) {
  const [kind, setKind] = useState<Kind>(initialKind);
  const [postingDate, setPostingDate] = useState(getTodayBS);
  const [narration, setNarration] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [amount, setAmount] = useState("");
  const [reference, setReference] = useState("");
  const [lines, setLines] = useState(emptyLines);
  const [posted, setPosted] = useState<Journal>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const nextLine = useRef(2);
  const request = useRef<{ payload: string; key: string } | null>(null);
  const source = ledgers.filter(ledger => isLiquid(ledger) === (kind !== "RECEIPT"));
  const destination = ledgers.filter(ledger => ledger.id !== from && isLiquid(ledger) === (kind !== "PAYMENT"));
  const fromLedger = source.find(ledger => ledger.id === from);
  const toLedger = destination.find(ledger => ledger.id === to);
  const manual = kind === "JOURNAL";
  const party = kind === "PAYMENT" ? toLedger : kind === "RECEIPT" ? fromLedger : undefined;
  const supportsBills = billWiseEnabled && !!party && !party.feeRole && partyGroups.includes(party.group);
  const billKey = supportsBills ? `/inventory/settlement-options?partyLedgerId=${encodeURIComponent(party!.id)}&kind=${kind}` : null;
  const bills = useSWRInfinite<SettlementPage>((index, previous) => {
    if (!billKey || (index > 0 && !previous?.nextBefore)) return null;
    return index === 0 ? billKey : billKey + "&before=" + previous?.nextBefore;
  });
  const options = bills.data?.flatMap(page => page.documents) ?? [];
  const moreReferences = !!bills.data?.at(-1)?.nextBefore;
  const loadingBills = supportsBills && (!bills.data || bills.isValidating);
  const selectedBill = supportsBills ? options.find(option => option.id === reference) : undefined;
  // Explicitly choose an unallocated voucher when actual bill references exist.
  const showBillChoice = supportsBills && (options.length > 0 || moreReferences || !!reference
    || party?.group === "SUNDRY_CREDITORS" || party?.group === "SUNDRY_DEBTORS");
  const invalidReference = supportsBills && (!!bills.error || loadingBills || (showBillChoice
    && (!reference || (reference !== onAccount && !selectedBill))));
  const enteredPaisa = amountInPaisa(amount);
  const remainingPaisa = selectedBill ? amountInPaisa(selectedBill.outstanding) : null;
  const validBillAmount = remainingPaisa !== null && enteredPaisa !== null && enteredPaisa > BigInt(0) && enteredPaisa <= remainingPaisa;
  const validBillDate = !selectedBill || postingDate >= selectedBill.minimumPostingDate;
  const fundCheck = useSWR<Ledger[]>(!manual && kind !== "RECEIPT" && fromLedger && postingDate
    ? `/accounting/ledgers?asOf=${encodeURIComponent(postingDate)}` : null);
  const bookBalance = fundCheck.data?.find(ledger => ledger.id === from)?.balance;
  const debit = lines.reduce((sum, line) => line.side === "debit" ? sum + (amountInPaisa(line.amount) ?? BigInt(0)) : sum, BigInt(0));
  const credit = lines.reduce((sum, line) => line.side === "credit" ? sum + (amountInPaisa(line.amount) ?? BigInt(0)) : sum, BigInt(0));

  function updateLine(key: number, change: Partial<Omit<DraftLine, "key">>) {
    setLines(current => current.map(line => line.key === key ? { ...line, ...change } : line));
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setError("");
    if (!postingDate || (!selectedBill && !narration.trim())) {
      setError("Enter a posting date and narration.");
      return;
    }
    const header = { kind, postingDate, narration: narration.trim() };
    let payload;
    if (manual) {
      if (!lines.every(line => line.ledgerId && (amountInPaisa(line.amount) ?? BigInt(0)) > BigInt(0))
        || new Set(lines.map(line => line.ledgerId)).size < 2 || debit !== credit) {
        setError("Choose at least two ledgers, enter positive amounts, and make the debit and credit totals equal.");
        return;
      }
      payload = { ...header, lines: lines.map(line => ({
        ledgerId: line.ledgerId, debit: line.side === "debit" ? line.amount : "0", credit: line.side === "credit" ? line.amount : "0",
      })) };
    } else {
      if (!fromLedger || !toLedger || (amountInPaisa(amount) ?? BigInt(0)) <= BigInt(0)) {
        setError("Choose the source and destination ledgers and enter a positive amount in rupees.");
        return;
      }
      payload = { ...header, fromLedgerId: from, toLedgerId: to, amount };
    }

    if (invalidReference) {
      setError("Load the available references and select a bill or explicitly choose on account.");
      return;
    }
    if (selectedBill && (!validBillAmount || !validBillDate)) {
      setError(!validBillDate ? "Choose a posting date on or after the last linked transaction." : "Enter a positive amount no greater than the remaining reference balance.");
      return;
    }
    const settlementPayload = selectedBill ? {
      partyLedgerId: party!.id, kind, ledgerId: kind === "PAYMENT" ? from : to,
      amount, postingDate, narration: narration.trim(),
    } : null;
    const signature = JSON.stringify(selectedBill ? { reference: selectedBill.id, ...settlementPayload } : payload);
    if (request.current?.payload !== signature) request.current = { payload: signature, key: crypto.randomUUID() };
    setBusy(true);
    try {
      const result = selectedBill
        ? (await api.post<{ journal: Journal }>(`/inventory/documents/${encodeURIComponent(selectedBill.id)}/settlements`,
          { ...settlementPayload, requestKey: request.current.key })).journal
        : await api.post<Journal>("/accounting/journals", { ...payload, requestKey: request.current.key });
      setPosted(result);
      setNarration("");
      setAmount("");
      setLines(emptyLines);
      setReference("");
      if (supportsBills) void bills.mutate();
      request.current = null;
      void fundCheck.mutate();
      onPost();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
      <form onSubmit={submit} className="card space-y-4 p-4 sm:p-6">
        <h2 className="text-lg font-bold text-primary">New Voucher</h2>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="text-sm text-primary">Voucher type
            <select className="input mt-1 w-full" value={kind} onChange={event => {
              setKind(event.target.value as Kind); setFrom(""); setTo(""); setReference(""); setAmount(""); setError(""); setPosted(undefined);
            }}>
              {Object.entries(types).map(([id, type]) => <option key={id} value={id}>{type.label}</option>)}
            </select>
          </label>
          <BSDatePicker label="Posting date (BS)" value={postingDate} onChange={setPostingDate} required />
        </div>
        {kind === "RECEIPT" && <p className="text-sm text-slate-600">School fee payments post automatically from Fee Collection.</p>}
        {manual ? (
          <div className="space-y-3">
            {lines.map((line, index) => (
              <div key={line.key} className="grid items-end gap-2 rounded-lg border border-slate-200 p-3 sm:grid-cols-[minmax(0,2fr)_1fr_1fr_auto]">
                <label className="text-sm text-primary">Ledger {index + 1}<LedgerSelect ledgers={ledgers} value={line.ledgerId}
                  onChange={id => updateLine(line.key, { ledgerId: id })} /></label>
                <label className="text-sm text-primary">Side<select className="input mt-1 w-full" value={line.side}
                  onChange={event => updateLine(line.key, { side: event.target.value as DraftLine["side"] })}>
                  <option value="debit">Debit</option><option value="credit">Credit</option>
                </select></label>
                <label className="text-sm text-primary">Amount (Rs)<input className="input mt-1 w-full" value={line.amount}
                  inputMode="decimal" required onChange={event => updateLine(line.key, { amount: event.target.value })} /></label>
                <button type="button" aria-label={`Remove journal line ${index + 1}`} className="btn-outline min-h-9"
                  disabled={lines.length <= 2} onClick={() => setLines(current => current.filter(entry => entry.key !== line.key))}><Trash2 size={16} /></button>
              </div>
            ))}
            <button type="button" className="btn-outline text-sm" disabled={lines.length >= 30}
              onClick={() => {
                const key = nextLine.current++;
                setLines(current => [...current, { key, ledgerId: "", side: "debit", amount: "" }]);
              }}><Plus size={16} /> Add Line</button>
          </div>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-sm text-primary">{kind === "RECEIPT" ? "Received from (ledger)" : kind === "CONTRA" ? "Transfer from" : "Paid from"}
              <LedgerSelect ledgers={source} value={from} onChange={id => { setFrom(id); if (kind === "RECEIPT") { setReference(""); setAmount(""); } if (id === to) setTo(""); }} />
              {bookBalance !== undefined && <span className="mt-1 block text-xs text-slate-600">
                Book balance on posting date {signedMoney(bookBalance)}
              </span>}
            </label>
            <label className="text-sm text-primary">{kind === "RECEIPT" ? "Received into (cash or bank)" : kind === "CONTRA" ? "Transfer to" : "Paid for (ledger)"}
              <LedgerSelect ledgers={destination} value={to} onChange={id => { setTo(id); if (kind === "PAYMENT") { setReference(""); setAmount(""); } }} />
            </label>
            {supportsBills && (bills.error ? <p role="alert" className="sm:col-span-2 text-sm text-red-700">
              Could not load bill references. <button type="button" className="underline" onClick={() => void bills.mutate()}>Retry</button>
            </p> : !bills.data ? <p role="status" className="sm:col-span-2 text-sm text-slate-600">Loading bill references…</p> : showBillChoice ? (
              <div className="sm:col-span-2 space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-3">
                <label className="block text-sm font-medium text-primary">Against reference
                  <select className="input mt-1 w-full" value={reference} required onChange={event => {
                    setReference(event.target.value); setAmount(""); setError(""); setPosted(undefined);
                  }}>
                    <option value="">Select a bill reference</option>
                    {options.map(option => <option key={option.id} value={option.id}>
                      {option.externalRef ? `${option.externalRef} · ${option.fiscalRef}` : option.fiscalRef} · {formatMoney(option.outstanding)} {option.isRefund ? "refund" : "outstanding"}
                    </option>)}
                    <option value={onAccount}>On account · not linked to a bill</option>
                  </select>
                </label>
                {moreReferences && <button type="button" className="text-sm text-blue-700 underline" disabled={bills.isValidating}
                  onClick={() => void bills.setSize(size => size + 1)}>Load older references</button>}
                {selectedBill ? <div className="grid grid-cols-2 gap-2 text-sm text-primary sm:grid-cols-3">
                  <div><span className="block text-xs text-slate-600">Original record</span>{formatMoney(selectedBill.total)}</div>
                  <div><span className="block text-xs text-slate-600">{selectedBill.isRefund ? "Refund due" : "Outstanding"}</span>{formatMoney(selectedBill.outstanding)}</div>
                  {validBillAmount && <div><span className="block text-xs text-slate-600">Remaining</span><strong>{formatPaisa(remainingPaisa! - enteredPaisa!)}</strong></div>}
                  <p className="col-span-full text-xs text-slate-600">Recorded {formatBSDateLong(selectedBill.postingDate)}. This voucher settles the existing record; no new sale, purchase or tax invoice is generated.</p>
                </div> : reference === onAccount ? <p className="text-xs text-amber-800">This records an unallocated payment or receipt. It will not reduce any linked bill balance. Choose a bill above if this settles a specific transaction.</p>
                  : !options.length && !moreReferences ? <p className="text-xs text-slate-600">No outstanding references for this voucher type. Choose on account for an advance or other unallocated transaction.</p>
                  : <p className="text-xs text-slate-600">Choose the original paper bill number or internal record reference. Previously posted unallocated vouchers are not included in linked bill balances.</p>}
                {reference && reference !== onAccount && !selectedBill && <p role="alert" className="text-xs text-red-700">This reference is no longer available. Refresh the list or choose another bill.</p>}
                {!validBillDate && <p className="text-xs text-red-700">Choose a date on or after {formatBSDateLong(selectedBill!.minimumPostingDate)}.</p>}
              </div>
            ) : null)}
            <label className="text-sm text-primary">Amount (Rs)<input className="input mt-1 w-full" value={amount}
              inputMode="decimal" required onChange={event => setAmount(event.target.value)} />
              {selectedBill && <>
                <button type="button" className="mt-1 block text-xs text-blue-700 underline" onClick={() => setAmount(selectedBill.outstanding)}>Use full outstanding amount</button>
                {amount && !validBillAmount && <span className="block text-xs text-red-700">Enter a positive amount up to {formatMoney(selectedBill.outstanding)}.</span>}
              </>}
            </label>
          </div>
        )}
        <label className="block text-sm text-primary">Narration{selectedBill ? " (optional)" : ""}
          <textarea className="input mt-1 w-full" rows={2} value={narration} required={!selectedBill} maxLength={selectedBill ? 350 : 500}
            onChange={event => setNarration(event.target.value)} />
        </label>
        {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">{error}</p>}
        <button className="btn-primary text-sm" disabled={busy || ledgers.length < 2 || !!invalidReference || (!!selectedBill && (!validBillAmount || !validBillDate))}>{busy ? "Posting…" : "Post Voucher"}</button>
      </form>

      <section className="card space-y-3 p-4 sm:p-5" aria-live="polite">
        {posted ? (
          <>
            <h2 className="text-base font-bold text-emerald-800">Posted {voucherReference(posted)}</h2>
            <p className="text-sm text-slate-600">{posted.narration}</p>
            <JournalLines lines={posted.lines} />
          </>
        ) : (
          <>
            <h2 className="text-base font-bold text-primary">Journal Preview</h2>
            {manual ? (
              <dl className="space-y-2 text-sm">
                <div className="flex justify-between"><dt>Total debit</dt><dd>{formatPaisa(debit)}</dd></div>
                <div className="flex justify-between"><dt>Total credit</dt><dd>{formatPaisa(credit)}</dd></div>
              </dl>
            ) : fromLedger && toLedger && amountInPaisa(amount) !== null ? (
              <JournalLines lines={[
                { ledger: toLedger, debit: amount, credit: "0.00" },
                { ledger: fromLedger, debit: "0.00", credit: amount },
              ]} />
            ) : (
              <p className="text-sm text-slate-600">Choose the ledgers and amount to preview the debit and credit.</p>
            )}
          </>
        )}
      </section>
    </div>
  );
}
