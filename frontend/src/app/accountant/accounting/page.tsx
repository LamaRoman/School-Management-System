"use client";

import { useRef, useState, type FormEvent } from "react";
import useSWR, { useSWRConfig } from "swr";
import { InventoryWorkspace } from "./InventoryWorkspace";
import { AccountingReports } from "./AccountingReports";
import { BankReconciliation } from "./BankReconciliation";
import { formatBalance, formatMoney, signedMoney, manualVoucherTypes as types, voucherReference, voucherTypes, type VoucherKind } from "./presentation";
import { ArrowDownLeft, ArrowLeftRight, ArrowRight, ArrowUpRight, Banknote, BookOpen, CalendarDays, FileText, Landmark, LayoutGrid, Link2, Package, Plus, ShoppingBag, ShoppingCart, Trash2 } from "lucide-react";
import BSDatePicker from "@/components/ui/BSDatePicker";
import { api } from "@/lib/api";
import { useAuth } from "@/hooks/useAuth";
import { formatBSDateLong, getTodayBS } from "@/lib/bsDate";

const groups = {
  CASH_IN_HAND: "Cash-in-Hand",
  BANK_ACCOUNTS: "Bank Accounts",
  CURRENT_ASSETS: "Current Assets",
  FIXED_ASSETS: "Fixed Assets",
  CURRENT_LIABILITIES: "Current Liabilities",
  DUTIES_AND_TAXES: "Duties and Taxes",
  CAPITAL_ACCOUNT: "Capital Account",
  DIRECT_INCOME: "Direct Income",
  INDIRECT_INCOME: "Indirect Income",
  DIRECT_EXPENSES: "Direct Expenses",
  INDIRECT_EXPENSES: "Indirect Expenses",
};

type Group = keyof typeof groups;
type Kind = keyof typeof types;
type View = "overview" | "chart" | "voucher" | "journals" | "stock" | "purchases" | "sales" | "reports" | "reconciliation";
type Navigation =
  | { view: "voucher"; voucherKind?: Kind }
  | { view: "purchases" | "sales"; newInvoice?: boolean }
  | { view: Exclude<View, "voucher" | "purchases" | "sales"> };

interface Ledger {
  id: string;
  code: string;
  name: string;
  group: Group;
  debit: string;
  credit: string;
  balance: string;
  managedByStock: boolean;
}

interface Journal {
  id: string;
  number: number;
  kind: VoucherKind;
  postingDate: string;
  feeReceiptNumber: string | null;
  narration: string;
  createdBy: { email: string };
  lines: { ledger: { id: string; code: string; name: string }; debit: string; credit: string }[];
}

const tabs = [
  { id: "overview", label: "Overview", icon: LayoutGrid },
  { id: "chart", label: "Chart of Accounts", icon: BookOpen },
  { id: "voucher", label: "New Voucher", icon: ArrowLeftRight },
  { id: "journals", label: "Posted Journals", icon: FileText },
  { id: "stock", label: "Stock", icon: Package },
  { id: "purchases", label: "Purchases", icon: ShoppingCart },
  { id: "sales", label: "Sales", icon: ShoppingBag },
  { id: "reconciliation", label: "Bank Reconciliation", icon: Link2 },
  { id: "reports", label: "Accounting Reports", icon: CalendarDays },
] as const;

const quickActions = [
  { label: "Record Expense", detail: "Pay for printing, stationery, or another expense from cash, petty cash, or bank.", icon: ArrowUpRight, target: { view: "voucher", voucherKind: "PAYMENT" } },
  { label: "Record Money Received", detail: "Enter a cash or bank receipt.", icon: ArrowDownLeft, target: { view: "voucher", voucherKind: "RECEIPT" } },
  { label: "Transfer Funds", detail: "Move money between cash, bank, and petty cash.", icon: ArrowLeftRight, target: { view: "voucher", voucherKind: "CONTRA" } },
  { label: "Enter Purchase", detail: "Record a supplier invoice and receive stock.", icon: ShoppingCart, target: { view: "purchases", newInvoice: true } },
  { label: "Enter Sale", detail: "Record a customer invoice and issue stock.", icon: ShoppingBag, target: { view: "sales", newInvoice: true } },
  { label: "Match Bank Deposit", detail: "Match a bank statement entry to a posted fee receipt.", icon: Link2, target: { view: "reconciliation" } },
] as const satisfies ReadonlyArray<{ label: string; detail: string; icon: typeof ArrowRight; target: Navigation }>;

const oversightActions = [
  { label: "Accounting Reports", detail: "Review the Day Book and closing balances.", icon: CalendarDays, target: { view: "reports" } },
  { label: "Posted Journals", detail: "Inspect vouchers and their debit and credit lines.", icon: FileText, target: { view: "journals" } },
  { label: "Stock", detail: "Review quantities and inventory value.", icon: Package, target: { view: "stock" } },
] as const satisfies ReadonlyArray<{ label: string; detail: string; icon: typeof ArrowRight; target: Navigation }>;

function CashAndBankBalances({ onStatement, onSetup, readOnly }: {
  onStatement: (ledgerId: string) => void; onSetup: () => void; readOnly: boolean;
}) {
  const date = getTodayBS();
  const result = useSWR<Ledger[]>(`/accounting/ledgers?asOf=${encodeURIComponent(date)}`, { dedupingInterval: 0 });
  const accounts = result.data?.filter(isLiquid) ?? [];
  return (
    <section aria-labelledby="cash-and-bank" className="card p-4 sm:p-6">
      <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="cash-and-bank" className="text-lg font-bold text-primary">Cash &amp; Bank Balances</h2>
        <p className="text-sm text-slate-600">Book balances as of {formatBSDateLong(date)}</p>
      </div>
      {result.error ? (
        <p role="alert" className="text-sm text-red-700">Could not load balances. <button className="underline" onClick={() => void result.mutate()}>Retry</button></p>
      ) : !result.data ? (
        <p role="status" className="text-sm text-slate-600">Loading balances…</p>
      ) : accounts.length ? (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {accounts.map(account => {
            const Icon = account.group === "BANK_ACCOUNTS" ? Landmark : Banknote;
            return (
              <button key={account.id} type="button" onClick={() => onStatement(account.id)}
                className="group flex items-center gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4 text-left transition-colors hover:border-blue-300 hover:bg-blue-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
                <Icon size={20} aria-hidden className="box-content shrink-0 rounded-lg bg-white p-2.5 text-primary" />
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold text-slate-700">{account.name}</span>
                  <span className={`mt-1 block text-xl font-bold tabular-nums ${account.balance.startsWith("-") ? "text-red-700" : "text-primary"}`}>{signedMoney(account.balance)}</span>
                </span>
                <ArrowRight size={16} aria-hidden className="shrink-0 text-slate-500 group-hover:text-primary" />
              </button>
            );
          })}
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-3 text-sm text-slate-600">
          <p>No cash or bank ledgers have been set up.</p>
          {!readOnly && <button type="button" onClick={onSetup} className="btn-outline text-sm">Open Chart of Accounts</button>}
        </div>
      )}
    </section>
  );
}

function AccountingOverview({ onNavigate, onStatement, readOnly }: {
  onNavigate: (navigation: Navigation) => void; onStatement: (ledgerId: string) => void; readOnly: boolean;
}) {
  const actions = readOnly ? oversightActions : quickActions;
  return (
    <div className="space-y-4">
      <CashAndBankBalances onStatement={onStatement} onSetup={() => onNavigate({ view: "chart" })} readOnly={readOnly} />
      <section aria-labelledby="accounting-actions" className="card p-4 sm:p-6">
        <h2 id="accounting-actions" className="text-lg font-bold text-primary">{readOnly ? "Accounting Overview" : "Quick Actions"}</h2>
        <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {actions.map(({ label, detail, icon: Icon, target }) => (
            <button type="button" key={label} onClick={() => onNavigate(target)}
              className="group flex min-h-24 items-center gap-3 rounded-xl border border-slate-200 p-4 text-left transition-colors hover:border-blue-300 hover:bg-blue-50/60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
              <Icon size={20} aria-hidden className="box-content shrink-0 rounded-lg bg-blue-50 p-2.5 text-primary" />
              <span className="flex-1">
                <span className="block font-semibold text-primary">{label}</span>
                <span className="mt-1 block text-sm text-slate-600">{detail}</span>
              </span>
              <ArrowRight size={16} aria-hidden className="shrink-0 text-slate-500 group-hover:text-primary" />
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}

const isLiquid = (ledger: Ledger) => ledger.group === "CASH_IN_HAND" || ledger.group === "BANK_ACCOUNTS";
const errorMessage = (error: unknown) => error instanceof Error ? error.message : "Could not complete the request.";

function amountInPaisa(value: string) {
  if (!/^\d{1,14}(?:\.\d{1,2})?$/.test(value)) return null;
  const [whole, fraction = ""] = value.split(".");
  return BigInt(whole) * BigInt(100) + BigInt(fraction.padEnd(2, "0"));
}

function formatPaisa(paisa: bigint) {
  return formatMoney(`${paisa / BigInt(100)}.${String(paisa % BigInt(100)).padStart(2, "0")}`);
}

function Chart({ ledgers, onChange, onStatement, readOnly }: {
  ledgers: Ledger[]; onChange: () => Promise<unknown>; onStatement: (id: string) => void; readOnly: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  async function write(action: () => Promise<unknown>, success: string) {
    setError("");
    setMessage("");
    setBusy(true);
    try {
      await action();
      await onChange();
      setMessage(success);
      setEditing(false);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  function addLedger(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    void write(() => api.post("/accounting/ledgers", {
      code: fields.get("code"), name: fields.get("name"), group: fields.get("group"),
    }), "Ledger added.");
  }

  return (
    <section className="card overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 p-4 sm:p-5">
        <h2 className="text-lg font-bold text-primary">Ledgers</h2>
        {!readOnly && <div className="flex flex-wrap gap-2">
          {!["1000", "1010", "1100", "3000", "6100", "6150"].every(code => ledgers.some(ledger => ledger.code === code)) && <button type="button" disabled={busy}
            onClick={() => void write(() => api.post("/accounting/ledgers/starter", {}), "Starter chart created.")}
            className="btn-outline text-sm">Set up starter ledgers</button>}
          <button type="button" className="btn-primary text-sm" onClick={() => setEditing(!editing)}><Plus size={16} /> Add Ledger</button>
        </div>}
      </div>
      {editing && !readOnly && (
        <form onSubmit={addLedger} className="grid items-end gap-3 border-y border-slate-100 bg-slate-50 px-4 py-4 sm:grid-cols-[1fr_2fr_2fr_auto] sm:px-5">
          <label className="text-sm text-primary">Code<input className="input mt-1 w-full" name="code" maxLength={16} required /></label>
          <label className="text-sm text-primary">Ledger name<input className="input mt-1 w-full" name="name" maxLength={100} required /></label>
          <label className="text-sm text-primary">Account group<select className="input mt-1 w-full" name="group" required defaultValue="">
            <option value="" disabled>Select a group</option>
            {Object.entries(groups).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </select></label>
          <button className="btn-primary text-sm" disabled={busy}>Save Ledger</button>
        </form>
      )}
      {message && <p role="status" className="px-5 py-2 text-sm text-emerald-800">{message}</p>}
      {error && <p role="alert" className="px-5 py-2 text-sm text-red-700">{error}</p>}
      {ledgers.length === 0 ? (
        <p className="px-5 pb-5 text-sm text-slate-600">{readOnly ? "No ledgers have been set up." : "Set up the starter chart or add your own ledgers to begin posting."}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-100 text-left text-xs text-slate-700">
              <tr>{["Code", "Ledger", "Group", "Debits", "Credits", "Balance"].map(label => <th key={label} scope="col" className="whitespace-nowrap px-4 py-3">{label}</th>)}</tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {ledgers.map(ledger => (
                <tr key={ledger.id}>
                  <td className="px-4 py-3 text-slate-600">{ledger.code}</td>
                  <td className="whitespace-nowrap px-4 py-3">
                    <button type="button" className="font-semibold text-primary hover:underline" title="View ledger statement" onClick={() => onStatement(ledger.id)}>{ledger.name}</button>
                  </td>
                  <td className="whitespace-nowrap px-4 py-3">{groups[ledger.group]}</td>
                  <td className="whitespace-nowrap px-4 py-3 tabular-nums">{formatMoney(ledger.debit)}</td>
                  <td className="whitespace-nowrap px-4 py-3 tabular-nums">{formatMoney(ledger.credit)}</td>
                  <td className="whitespace-nowrap px-4 py-3 font-semibold tabular-nums">
                    {formatBalance(ledger.balance)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function LedgerSelect({ ledgers, value, onChange }: { ledgers: Ledger[]; value: string; onChange: (id: string) => void }) {
  return (
    <select className="input mt-1 w-full" required value={value} onChange={event => onChange(event.target.value)}>
      <option value="">Select a ledger</option>
      {ledgers.map(ledger => <option key={ledger.id} value={ledger.id}>{ledger.name} · {groups[ledger.group]}</option>)}
    </select>
  );
}

function JournalLines({ lines }: { lines: Journal["lines"] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="text-left text-xs text-slate-600">
          <tr><th scope="col" className="py-2">Ledger</th><th scope="col" className="px-2 text-right">Debit</th><th scope="col" className="pl-2 text-right">Credit</th></tr>
        </thead>
        <tbody className="divide-y divide-slate-100 border-y border-slate-100">
          {lines.map((line, index) => (
            <tr key={index}>
              <td className="py-2 pr-3 font-medium text-primary">{line.ledger.name}</td>
              <td className="whitespace-nowrap px-2 text-right tabular-nums">{formatMoney(line.debit)}</td>
              <td className="whitespace-nowrap pl-2 text-right tabular-nums">{formatMoney(line.credit)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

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

function VoucherForm({ ledgers, onPost, initialKind = "PAYMENT" }: {
  ledgers: Ledger[]; onPost: () => void; initialKind?: Kind;
}) {
  const [kind, setKind] = useState<Kind>(initialKind);
  const [postingDate, setPostingDate] = useState(getTodayBS);
  const [narration, setNarration] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [amount, setAmount] = useState("");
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
  const debit = lines.reduce((sum, line) => line.side === "debit" ? sum + (amountInPaisa(line.amount) ?? BigInt(0)) : sum, BigInt(0));
  const credit = lines.reduce((sum, line) => line.side === "credit" ? sum + (amountInPaisa(line.amount) ?? BigInt(0)) : sum, BigInt(0));

  function updateLine(key: number, change: Partial<Omit<DraftLine, "key">>) {
    setLines(current => current.map(line => line.key === key ? { ...line, ...change } : line));
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setError("");
    if (!postingDate || !narration.trim()) {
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

    const signature = JSON.stringify(payload);
    if (request.current?.payload !== signature) request.current = { payload: signature, key: crypto.randomUUID() };
    setBusy(true);
    try {
      const result = await api.post<Journal>("/accounting/journals", { ...payload, requestKey: request.current.key });
      setPosted(result);
      setNarration("");
      setAmount("");
      setLines(emptyLines);
      request.current = null;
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
              setKind(event.target.value as Kind); setFrom(""); setTo(""); setError(""); setPosted(undefined);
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
              <LedgerSelect ledgers={source} value={from} onChange={id => { setFrom(id); if (id === to) setTo(""); }} />
            </label>
            <label className="text-sm text-primary">{kind === "RECEIPT" ? "Received into (cash or bank)" : kind === "CONTRA" ? "Transfer to" : "Paid for (ledger)"}
              <LedgerSelect ledgers={destination} value={to} onChange={setTo} />
            </label>
            <label className="text-sm text-primary">Amount (Rs)<input className="input mt-1 w-full" value={amount}
              inputMode="decimal" required onChange={event => setAmount(event.target.value)} /></label>
          </div>
        )}
        <label className="block text-sm text-primary">Narration
          <textarea className="input mt-1 w-full" rows={2} value={narration} required maxLength={500}
            onChange={event => setNarration(event.target.value)} />
        </label>
        {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">{error}</p>}
        <button className="btn-primary text-sm" disabled={busy || ledgers.length < 2}>{busy ? "Posting…" : "Post Voucher"}</button>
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

function PostedJournals() {
  const [history, setHistory] = useState<number[]>([]);
  const before = history.at(-1);
  const result = useSWR<{ journals: Journal[]; nextBefore: number | null }>(`/accounting/journals${before ? `?before=${before}` : ""}`);
  return (
    <section className="card space-y-4 p-4 sm:p-5">
      <h2 className="text-lg font-bold text-primary">Posted Journals</h2>
      {result.error && <p role="alert" className="text-sm text-red-700">Could not load journals. <button onClick={() => void result.mutate()} className="underline">Retry</button></p>}
      {result.isLoading && <p role="status" className="text-sm text-slate-600">Loading journals…</p>}
      {result.data?.journals.length === 0 && <p className="text-sm text-slate-600">No vouchers posted yet.</p>}
      {result.data?.journals.map(journal => (
        <details key={journal.id} className="rounded-xl border border-slate-200 p-4">
          <summary className="cursor-pointer text-sm font-semibold text-primary">
            {voucherReference(journal)} · {voucherTypes[journal.kind].label} · {formatBSDateLong(journal.postingDate)} · {journal.feeReceiptNumber ? "School fees" : journal.narration}
          </summary>
          <p className="my-2 text-xs text-slate-600">Posted by {journal.createdBy.email}</p>
          <JournalLines lines={journal.lines} />
        </details>
      ))}
      {(history.length > 0 || result.data?.nextBefore) && <div className="flex justify-end gap-2">
        <button className="btn-outline text-sm" disabled={!history.length} onClick={() => setHistory(history.slice(0, -1))}>Newer</button>
        <button className="btn-outline text-sm" disabled={!result.data?.nextBefore} onClick={() => {
          if (result.data?.nextBefore) setHistory([...history, result.data.nextBefore]);
        }}>Older</button>
      </div>}
    </section>
  );
}

export default function AccountingPage() {
  const { user } = useAuth();
  const readOnly = user?.role !== "ACCOUNTANT";
  const [navigation, setNavigation] = useState<Navigation>({ view: "overview" });
  const view = readOnly && navigation.view === "voucher" ? "overview" : navigation.view;
  const [statementLedger, setStatementLedger] = useState("");
  const { mutate } = useSWRConfig();
  const ledgers = useSWR<Ledger[]>(view === "overview" || view === "reconciliation" ? null : "/accounting/ledgers");
  function openStatement(id: string) {
    setStatementLedger(id);
    setNavigation({ view: "reports" });
  }

  return (
    <main className="mx-auto max-w-[96rem] space-y-4 px-4 py-5 sm:px-6 xl:px-8">
      <h1 className="font-display text-3xl font-bold tracking-tight text-primary">Accounting</h1>
      <nav aria-label="Accounting sections" className="flex flex-wrap gap-2">
        {tabs.filter(tab => !readOnly || tab.id !== "voucher").map(({ id, label, icon: Icon }) => (
          <button key={id} type="button" aria-pressed={view === id} onClick={() => setNavigation({ view: id })}
            className={view === id ? "btn-primary text-sm" : "btn-outline text-sm"}><Icon size={16} /> {label}</button>
        ))}
      </nav>
      {view === "overview" ? <AccountingOverview onNavigate={setNavigation} onStatement={openStatement} readOnly={readOnly} />
        : view === "stock" || view === "purchases" || view === "sales"
        ? <InventoryWorkspace key={view} view={view} readOnly={readOnly} ledgers={ledgers.data ?? []}
          startInvoice={"newInvoice" in navigation && navigation.newInvoice}
          onChart={() => setNavigation({ view: "chart" })} />
        : view === "journals" ? <PostedJournals />
        : view === "reconciliation" ? <BankReconciliation readOnly={readOnly} />
        : view === "reports" ? <AccountingReports ledgers={ledgers.data ?? []} ledgerId={statementLedger} onLedgerChange={setStatementLedger} />
        : ledgers.error ? (
        <p role="alert" className="card p-4 text-sm text-red-700">Could not load the chart of accounts. <button onClick={() => void ledgers.mutate()} className="underline">Retry</button></p>
      ) : !ledgers.data ? <p role="status" className="card p-4 text-sm text-slate-600">Loading ledgers…</p>
        : view === "chart" ? <Chart ledgers={ledgers.data} readOnly={readOnly} onChange={ledgers.mutate} onStatement={openStatement} />
        : <VoucherForm initialKind={"voucherKind" in navigation ? navigation.voucherKind : undefined}
          ledgers={ledgers.data.filter(ledger => !ledger.managedByStock)} onPost={() => {
            void ledgers.mutate();
            void mutate(key => typeof key === "string" && (key.startsWith("/accounting/journals") || key.startsWith("/accounting/day-book") || key.startsWith("/accounting/ledger-statement") || key.startsWith("/accounting/financial-statements")));
          }} />}
    </main>
  );
}
