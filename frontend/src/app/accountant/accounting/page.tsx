"use client";

import { useRef, useState, type FormEvent } from "react";
import useSWR, { useSWRConfig } from "swr";
import { InventoryWorkspace } from "./InventoryWorkspace";
import { Bills } from "./Bills";
import { AccountingReports } from "./AccountingReports";
import { FeeReceiptParties, type ReceiptParties } from "./FeeReceiptParties";
import { FeeRecognition } from "./FeeRecognition";
import { BankReconciliation } from "./BankReconciliation";
import { formatBalance, formatMoney, signedMoney, manualVoucherTypes as types, voucherReference, voucherTypes, type VoucherKind } from "./presentation";
import { ArrowLeftRight, ArrowRight, ArrowUpRight, Banknote, Landmark, Plus, Trash2 } from "lucide-react";
import BSDatePicker from "@/components/ui/BSDatePicker";
import { useConfirm } from "@/components/ui/ConfirmDialog";
import { api } from "@/lib/api";
import { useAuth } from "@/hooks/useAuth";
import { formatBSDateLong, getTodayBS } from "@/lib/bsDate";

const groups = {
  CASH_IN_HAND: "Cash-in-Hand",
  BANK_ACCOUNTS: "Bank Accounts",
  CURRENT_ASSETS: "Current Assets",
  SUNDRY_DEBTORS: "Sundry Debtors",
  FIXED_ASSETS: "Fixed Assets",
  CURRENT_LIABILITIES: "Current Liabilities",
  SUNDRY_CREDITORS: "Sundry Creditors",
  DUTIES_AND_TAXES: "Duties and Taxes",
  CAPITAL_ACCOUNT: "Capital Account",
  DIRECT_INCOME: "Direct Income",
  INDIRECT_INCOME: "Indirect Income",
  DIRECT_EXPENSES: "Direct Expenses",
  INDIRECT_EXPENSES: "Indirect Expenses",
};

type Group = keyof typeof groups;
type Kind = keyof typeof types;
type View = "overview" | "chart" | "voucher" | "journals" | "stock" | "purchases" | "sales" | "reports" | "bills" | "reconciliation" | "feeRecognition";
type Navigation =
  | { view: "voucher"; voucherKind?: Kind }
  | { view: "reports"; report?: "ledger" }
  | { view: Exclude<View, "voucher" | "reports"> };

interface Ledger {
  id: string;
  code: string;
  name: string;
  group: Group;
  debit: string;
  credit: string;
  balance: string;
  managedByStock: boolean;
  canEdit?: boolean;
  hasPostings?: boolean;
  feeRole?: string | null;
}

interface Journal {
  id: string;
  number: number;
  kind: VoucherKind;
  postingDate: string;
  feeReceiptNumber: string | null;
  feeTiming?: "ADVANCE" | "MIXED" | "REGULAR" | null;
  receiptParties?: ReceiptParties | null;
  narration: string;
  createdBy: { email: string };
  lines: { ledger: { id: string; code: string; name: string }; debit: string; credit: string }[];
}

const sections = [
  { label: "Overview", entry: "overview", pages: [{ view: "overview", label: "Overview" }] },
  { label: "Books", entry: "journals", pages: [
    { view: "journals", label: "Posted Journals" },
    { view: "voucher", label: "New Voucher" },
    { view: "chart", label: "Chart of Accounts" },
  ] },
  { label: "Inventory", entry: "stock", pages: [
    { view: "stock", label: "Stock" },
    { view: "purchases", label: "Purchases" },
    { view: "sales", label: "Sales" },
  ] },
  { label: "Month-end", entry: "feeRecognition", pages: [
    { view: "feeRecognition", label: "Recognize Fees" },
    { view: "reconciliation", label: "Bank Reconciliation" },
  ] },
  { label: "Reports", entry: "reports", pages: [
    { view: "reports", label: "Accounting Reports" },
    { view: "bills", label: "Bills Payable & Receivable" },
  ] },
] as const satisfies ReadonlyArray<{ label: string; entry: View; pages: readonly { view: View; label: string }[] }>;

const quickActions = [
  { label: "Record Expense", icon: ArrowUpRight, target: { view: "voucher", voucherKind: "PAYMENT" } },
  { label: "Transfer Funds", icon: ArrowLeftRight, target: { view: "voucher", voucherKind: "CONTRA" } },
] as const satisfies ReadonlyArray<{ label: string; icon: typeof ArrowRight; target: Navigation }>;

function AccountingNavigation({ view, readOnly, onNavigate }: {
  view: View; readOnly: boolean; onNavigate: (navigation: Navigation) => void;
}) {
  const current = sections.find(section => section.pages.some(page => page.view === view));
  const pages = current?.pages.filter(page => !readOnly || page.view !== "voucher") ?? [];
  return (
    <div>
      <nav aria-label="Accounting sections" className="grid grid-cols-5 border-b border-slate-200 sm:flex sm:gap-1">
        {sections.map(section => (
          <button key={section.label} type="button" aria-current={current === section ? "true" : undefined}
            onClick={() => { if (current !== section) onNavigate({ view: section.entry }); }}
            className={`shrink-0 whitespace-nowrap border-b-2 px-1 py-2.5 text-xs font-semibold sm:px-4 sm:text-sm ${current === section
              ? "border-primary text-primary" : "border-transparent text-slate-600 hover:bg-slate-100 hover:text-primary"}`}>
            {section.label}
          </button>
        ))}
      </nav>
      {pages.length > 1 && (
        <nav aria-label={`${current?.label} pages`} className="flex flex-wrap gap-x-1 gap-y-0.5 pt-2">
          {pages.map(page => (
            <button key={page.view} type="button" aria-current={page.view === view ? "page" : undefined}
              onClick={() => { if (page.view !== view) onNavigate({ view: page.view }); }}
              className={`rounded-md px-2.5 py-2 text-sm ${page.view === view
                ? "bg-slate-200 font-semibold text-primary" : "text-slate-600 hover:bg-slate-100 hover:text-primary"}`}>
              {page.label}
            </button>
          ))}
        </nav>
      )}
    </div>
  );
}

function CashAndBankBalances({ onStatement, onSetup, readOnly }: {
  onStatement: (ledgerId: string) => void; onSetup: () => void; readOnly: boolean;
}) {
  const date = getTodayBS();
  const result = useSWR<Ledger[]>(`/accounting/ledgers?asOf=${encodeURIComponent(date)}`, { dedupingInterval: 0 });
  const accounts = result.data?.filter(isLiquid) ?? [];
  const cash = accounts.find(account => account.feeRole === "CASH")
    ?? accounts.find(account => account.group === "CASH_IN_HAND" && account.code !== "1010" && account.name.toLowerCase() !== "petty cash");
  const bank = accounts.find(account => account.feeRole === "BANK")
    ?? accounts.find(account => account.group === "BANK_ACCOUNTS");
  const cards = [
    { key: cash?.id ?? "cash", name: cash?.name ?? "Cash", ledger: cash, icon: Banknote },
    { key: bank?.id ?? "bank", name: bank?.name ?? "Bank", ledger: bank, icon: Landmark },
    ...accounts.filter(account => account.id !== cash?.id && account.id !== bank?.id).map(account => ({
      key: account.id, name: account.name, ledger: account, icon: account.group === "BANK_ACCOUNTS" ? Landmark : Banknote,
    })),
  ];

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
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {cards.map(({ key, name, ledger, icon: Icon }) => {
            const balance = ledger?.balance ?? "0.00";
            const onClick = ledger ? () => onStatement(ledger.id) : readOnly ? undefined : onSetup;
            const card = (
              <>
                <Icon size={20} aria-hidden className="box-content shrink-0 rounded-lg bg-white p-2.5 text-primary" />
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold text-slate-700">{name}</span>
                  <span className={`mt-1 block text-xl font-bold tabular-nums ${balance.startsWith("-") ? "text-red-700" : "text-primary"}`}>{signedMoney(balance)}</span>
                  {!ledger && <span className="mt-1 block text-xs text-slate-600">Ledger not set up</span>}
                </span>
              </>
            );
            const cardStyle = "flex items-center gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4 text-left";
            return onClick ? (
              <button key={key} type="button" onClick={onClick}
                className={`${cardStyle} group transition-colors hover:border-blue-300 hover:bg-blue-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary`}>
                {card}
                <ArrowRight size={16} aria-hidden className="shrink-0 text-slate-500 group-hover:text-primary" />
              </button>
            ) : <div key={key} className={cardStyle}>{card}</div>;
          })}
        </div>
      )}
    </section>
  );
}

function AccountingOverview({ onNavigate, onStatement, readOnly }: {
  onNavigate: (navigation: Navigation) => void; onStatement: (ledgerId: string) => void; readOnly: boolean;
}) {
  return (
    <div className="space-y-4">
      <CashAndBankBalances onStatement={onStatement} onSetup={() => onNavigate({ view: "chart" })} readOnly={readOnly} />
      {!readOnly && (
        <section aria-labelledby="accounting-actions" className="card flex flex-wrap items-center gap-x-5 gap-y-2 p-4">
          <h2 id="accounting-actions" className="text-sm font-semibold text-primary">Quick Actions</h2>
          <div className="flex flex-wrap gap-2">
            {quickActions.map(({ label, icon: Icon, target }) => (
              <button key={label} type="button" onClick={() => onNavigate(target)}
                className="inline-flex items-center gap-2 rounded-md bg-slate-100 px-3 py-2 text-sm font-medium text-primary hover:bg-slate-200">
                <Icon size={16} aria-hidden /> {label}
              </button>
            ))}
          </div>
        </section>
      )}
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
  const [form, setForm] = useState<Ledger | "new" | null>(null);
  const confirm = useConfirm();
  const editing = form && form !== "new" ? form : null;
  const reclassificationGroups = [
    ["DIRECT_INCOME", "INDIRECT_INCOME", "DIRECT_EXPENSES", "INDIRECT_EXPENSES"],
    ["CURRENT_ASSETS", "SUNDRY_DEBTORS"],
    ["CURRENT_LIABILITIES", "SUNDRY_CREDITORS"],
  ];
  const compatible = editing ? reclassificationGroups.find(group => group.includes(editing.group)) : undefined;
  const groupChoices = Object.entries(groups).filter(([id]) => !editing?.hasPostings || id === editing.group || compatible?.includes(id));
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
      setForm(null);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function saveLedger(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const fields = new FormData(event.currentTarget);
    const input = { code: fields.get("code"), name: fields.get("name"), group: fields.get("group") };
    if (!editing) {
      await write(() => api.post("/accounting/ledgers", input), "Ledger added.");
      return;
    }
    const confirmReclassification = Boolean(editing.hasPostings && input.group !== editing.group);
    if (confirmReclassification && !await confirm({
      title: "Change account group?",
      message: "Past reports will show this ledger in the new group. The amounts and dates on posted vouchers stay the same.",
      confirmLabel: "Change group",
      variant: "warning",
    })) return;
    await write(() => api.patch(`/accounting/ledgers/${editing.id}`, { ...input, confirmReclassification }), "Ledger updated.");
  }

  return (
    <section className="card overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 p-4 sm:p-5">
        <h2 className="text-lg font-bold text-primary">Ledgers</h2>
        {!readOnly && <div className="flex flex-wrap gap-2">
          {!["1000", "1010", "1100", "3000", "6100", "6150"].every(code => ledgers.some(ledger => ledger.code === code)) && <button type="button" disabled={busy}
            onClick={() => void write(() => api.post("/accounting/ledgers/starter", {}), "Starter chart created.")}
            className="btn-outline text-sm">Set up starter ledgers</button>}
          <button type="button" className="btn-primary text-sm" disabled={busy} onClick={() => setForm(form === "new" ? null : "new")}><Plus size={16} /> Add Ledger</button>
        </div>}
      </div>
      {form && !readOnly && (
        <form key={editing?.id ?? "new"} onSubmit={saveLedger} className="space-y-3 border-y border-slate-100 bg-slate-50 px-4 py-4 sm:px-5">
          {editing && <h3 className="font-semibold text-primary">Edit {editing.name}</h3>}
          <div className="grid items-end gap-3 sm:grid-cols-[1fr_2fr_2fr_auto]">
            <label className="text-sm text-primary">Code<input className="input mt-1 w-full" name="code" maxLength={16} defaultValue={editing?.code ?? ""} required /></label>
            <label className="text-sm text-primary">Ledger name<input className="input mt-1 w-full" name="name" maxLength={100} defaultValue={editing?.name ?? ""} autoFocus required /></label>
            <label className="text-sm text-primary">Account group<select className="input mt-1 w-full" name="group" required defaultValue={editing?.group ?? ""}>
              <option value="" disabled>Select a group</option>
              {groupChoices.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
            </select></label>
            <div className="flex gap-2">
              <button className="btn-primary text-sm" disabled={busy}>{editing ? "Save Changes" : "Save Ledger"}</button>
              <button type="button" className="btn-ghost text-sm" disabled={busy} onClick={() => setForm(null)}>Cancel</button>
            </div>
          </div>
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
              <tr>{["Code", "Ledger", "Group", "Debits", "Credits", "Balance"].map(label => <th key={label} scope="col" className="whitespace-nowrap px-4 py-3">{label}</th>)}{!readOnly && <th scope="col"><span className="sr-only">Actions</span></th>}</tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {ledgers.map(ledger => (
                <tr key={ledger.id}>
                  <td className="px-4 py-3 text-slate-600">{ledger.code}</td>
                  <td className="whitespace-nowrap px-4 py-3">
                    <button type="button" className="font-semibold text-primary hover:underline" title="View ledger statement" onClick={() => onStatement(ledger.id)}>{ledger.name}</button>
                    {ledger.feeRole === "RECEIPTS_CLEARING" && <span className="block text-xs text-slate-600">Fees awaiting recognition, including advances</span>}
                  </td>
                  <td className="whitespace-nowrap px-4 py-3">{groups[ledger.group]}</td>
                  <td className="whitespace-nowrap px-4 py-3 tabular-nums">{formatMoney(ledger.debit)}</td>
                  <td className="whitespace-nowrap px-4 py-3 tabular-nums">{formatMoney(ledger.credit)}</td>
                  <td className="whitespace-nowrap px-4 py-3 font-semibold tabular-nums">
                    {formatBalance(ledger.balance)}
                  </td>
                  {!readOnly && <td className="px-4 py-3 text-right">
                    {ledger.canEdit && <button type="button" disabled={busy} aria-label={`Edit ${ledger.name}`}
                      className="text-sm font-medium text-blue-700 hover:underline" onClick={() => {
                        setError(""); setMessage(""); setForm(ledger);
                      }}>Edit</button>}
                  </td>}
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
              {bookBalance !== undefined && <span className="mt-1 block text-xs text-slate-600">
                Book balance on posting date {signedMoney(bookBalance)}
              </span>}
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
            {voucherReference(journal)} · {voucherTypes[journal.kind].label} · {formatBSDateLong(journal.postingDate)} · {journal.feeTiming === "ADVANCE" ? "Advance fee payment" : journal.feeTiming === "MIXED" ? "School fees · includes advance" : journal.feeReceiptNumber ? "School fees" : journal.narration}
            {journal.receiptParties && <span className="mt-1 block pl-4"><FeeReceiptParties parties={journal.receiptParties} /></span>}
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
  const ledgers = useSWR<Ledger[]>(view === "overview" || view === "reconciliation" || view === "feeRecognition" || view === "bills" ? null : "/accounting/ledgers");
  function openStatement(id: string) {
    setStatementLedger(id);
    setNavigation({ view: "reports", report: "ledger" });
  }

  return (
    <main className="mx-auto max-w-[96rem] space-y-4 px-4 py-5 sm:px-6 xl:px-8">
      <h1 className="font-display text-3xl font-bold tracking-tight text-primary">Accounting</h1>
      <AccountingNavigation view={view} readOnly={readOnly} onNavigate={setNavigation} />
      {view === "overview" ? <AccountingOverview onNavigate={setNavigation} onStatement={openStatement} readOnly={readOnly} />
        : view === "stock" || view === "purchases" || view === "sales"
        ? <InventoryWorkspace key={view} view={view} readOnly={readOnly} ledgers={ledgers.data ?? []} />
        : view === "journals" ? <PostedJournals />
        : view === "reconciliation" ? <BankReconciliation readOnly={readOnly} />
        : view === "feeRecognition" ? <FeeRecognition readOnly={readOnly} />
        : view === "bills" ? <Bills />
        : view === "reports" ? <AccountingReports ledgers={ledgers.data ?? []} ledgerId={statementLedger} onLedgerChange={setStatementLedger}
          initialReport={navigation.view === "reports" ? navigation.report : undefined} />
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
