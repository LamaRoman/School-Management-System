import useSWR from "swr";
import { ArrowDownLeft, ArrowLeftRight, ArrowRight, ArrowUpRight, Banknote, BookOpen, Boxes, Landmark, Wallet } from "lucide-react";
import { formatBSDateLong, getTodayBS } from "@/lib/bsDate";
import { signedMoney } from "./presentation";
import { isLiquid, type Ledger } from "./ledgers";
import type { Navigation } from "./AccountingNavigation";

const quickActions = [
  { label: "Record payment", detail: "Expenses or supplier payments", icon: ArrowUpRight, target: { view: "voucher", voucherKind: "PAYMENT" } },
  { label: "Record receipt", detail: "Customer payments or other receipts", icon: ArrowDownLeft, target: { view: "voucher", voucherKind: "RECEIPT" } },
  { label: "Transfer funds", detail: "Move money between accounts", icon: ArrowLeftRight, target: { view: "voucher", voucherKind: "CONTRA" } },
] as const satisfies ReadonlyArray<{ label: string; detail: string; icon: typeof ArrowRight; target: Navigation }>;

type BillsSummary = Record<"payable" | "receivable", { totalDue: string; totalCredit: string; parties: { id: string; due: string }[] }>;

function sumBalances(accounts: Ledger[]) {
  const total = accounts.reduce((sum, account) => {
    const [whole, fraction = ""] = account.balance.replace(/^-/, "").split(".");
    const value = BigInt(whole) * BigInt(100) + BigInt(fraction.padEnd(2, "0"));
    return sum + (account.balance.startsWith("-") ? -value : value);
  }, BigInt(0));
  const absolute = total < BigInt(0) ? -total : total;
  return (total < BigInt(0) ? "-" : "") + (absolute / BigInt(100)).toString() + "." + (absolute % BigInt(100)).toString().padStart(2, "0");
}

export function AccountingOverview({ onNavigate, onStatement, readOnly, inventoryReadable }: {
  onNavigate: (navigation: Navigation) => void; onStatement: (ledgerId: string) => void; readOnly: boolean; inventoryReadable: boolean;
}) {
  const date = getTodayBS();
  const ledgerResult = useSWR<Ledger[]>(`/accounting/ledgers?asOf=${encodeURIComponent(date)}`, { dedupingInterval: 0 });
  const billResult = useSWR<BillsSummary>(`/accounting/bills?asOf=${encodeURIComponent(date)}`);
  const accounts = ledgerResult.data?.filter(isLiquid) ?? [];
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
  const stock = ledgerResult.data?.find(ledger => ledger.managedByStock && ledger.code === "INV-STOCK");
  const summary = [
    { label: "Bills payable", amount: billResult.data?.payable.totalDue, description: "Due to suppliers", icon: ArrowUpRight,
      tone: "text-amber-800 bg-amber-50", target: { view: "bills", billsSide: "payable" } as const, error: billResult.error, retry: billResult.mutate },
    { label: "Bills receivable", amount: billResult.data?.receivable.totalDue, description: "Due from customers", icon: ArrowDownLeft,
      tone: "text-teal-800 bg-teal-50", target: { view: "bills", billsSide: "receivable" } as const, error: billResult.error, retry: billResult.mutate },
    ...(inventoryReadable ? [{ label: "Stock value", amount: ledgerResult.data ? stock?.balance ?? "0.00" : undefined, description: "Inventory carrying value", icon: Boxes,
      tone: "text-slate-700 bg-slate-100", target: { view: "stock" } as const, error: ledgerResult.error, retry: ledgerResult.mutate }] : []),
  ];

  return (
    <div className="space-y-4">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-primary">Financial overview</h2>
          <p className="mt-1 text-sm text-slate-600">Book balances as of {formatBSDateLong(date)}</p>
        </div>
        <button type="button" className="btn-outline text-sm" onClick={() => onNavigate({ view: "journals" })}>
          <BookOpen size={16} aria-hidden /> Open Day Book
        </button>
      </header>
      <div className="grid items-stretch gap-4 xl:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <section className="card p-4 sm:p-5" aria-labelledby="cash-and-bank">
          <div className="rounded-xl bg-[#125e59] p-5 text-white">
            <div className="flex items-center gap-2 text-sm font-medium text-teal-50">
              <Wallet size={20} aria-hidden />
              <h3 id="cash-and-bank" className="!text-teal-50">Total cash &amp; bank balance</h3>
            </div>
            {ledgerResult.error ? <p role="alert" className="mt-3 text-sm text-white">Could not load balances. <button type="button" className="underline" onClick={() => void ledgerResult.mutate()}>Retry</button></p>
              : !ledgerResult.data ? <p role="status" className="mt-3 text-sm text-teal-50">Loading balances…</p>
              : <p className="mt-2 break-words text-3xl font-bold tabular-nums sm:text-4xl">{signedMoney(sumBalances(accounts))}</p>}
            <p className="mt-2 text-xs text-teal-50">Cash on hand, bank accounts and petty cash combined</p>
          </div>
          {!ledgerResult.error && ledgerResult.data && (
            <div className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {cards.map(({ key, name, ledger, icon: Icon }) => {
                const balance = ledger?.balance ?? "0.00";
                const action = ledger ? () => onStatement(ledger.id) : readOnly ? undefined : () => onNavigate({ view: "chart" });
                const content = <>
                  <span className="flex items-center justify-between gap-2 text-sm font-semibold text-slate-700"><Icon size={19} aria-hidden className="text-teal-700" />{action && <ArrowRight size={15} aria-hidden className="text-slate-500" />}</span>
                  <span className="mt-2 block break-words text-sm font-medium text-slate-700">{name}</span>
                  <strong className={`mt-1 block break-words text-xl tabular-nums ${balance.startsWith("-") ? "text-red-700" : "text-primary"}`}>{signedMoney(balance)}</strong>
                  {!ledger && <span className="mt-1 block text-xs text-slate-500">Ledger not set up</span>}
                </>;
                const style = "min-w-0 rounded-xl border border-slate-200 bg-slate-50 p-3 text-left";
                return action ? <button key={key} type="button" onClick={action} className={style + " hover:border-teal-400 hover:bg-teal-50 focus-visible:outline-2 focus-visible:outline-teal-700"}>{content}</button>
                  : <div key={key} className={style}>{content}</div>;
              })}
            </div>
          )}
        </section>
        <section className="card p-4 sm:p-5" aria-labelledby="balances-title">
          <h3 id="balances-title" className="text-lg font-bold text-primary">{inventoryReadable ? "Outstanding & inventory" : "Outstanding bills"}</h3>
          <p className="mt-1 text-sm text-slate-600">{inventoryReadable ? "Outstanding bills and stock on hand" : "Balances due to suppliers and from customers"}</p>
          <div className="mt-3 divide-y divide-slate-100">
            {summary.map(({ label, amount, description, icon: Icon, tone, target, error, retry }) =>
              <div key={label} className="py-2">
                <button type="button" onClick={() => onNavigate(target)}
                  className="flex w-full items-center gap-3 rounded-lg p-2 text-left hover:bg-teal-50/60 focus-visible:outline-2 focus-visible:outline-teal-700">
                  <Icon size={20} aria-hidden className={`box-content shrink-0 rounded-lg p-2.5 ${tone}`} />
                  <span className="min-w-0 flex-1">
                    <span className="block font-semibold text-primary">{label}</span>
                    <span className="block text-xs text-slate-600">{description}</span>
                  </span>
                  <strong className="max-w-[46%] break-words text-right text-lg tabular-nums text-primary">{error ? "Unavailable" : amount === undefined ? "Loading…" : signedMoney(amount)}</strong>
                  <ArrowRight size={16} aria-hidden className="shrink-0 text-slate-500" />
                </button>
                {error && <p role="alert" className="px-2 text-xs text-red-700">Could not load. <button type="button" className="underline" onClick={() => void retry()}>Retry</button></p>}
              </div>
            )}
          </div>
          {billResult.data && !billResult.error && (billResult.data.payable.totalCredit !== "0.00" || billResult.data.receivable.totalCredit !== "0.00") && (
            <p className="mt-2 text-xs text-slate-600">Advances and credits are tracked separately in Bills Payable &amp; Receivable.</p>
          )}
        </section>
      </div>
      {!readOnly && (
        <section className="card p-4 sm:p-5" aria-labelledby="accounting-actions">
          <h3 id="accounting-actions" className="text-lg font-bold text-primary">Quick actions</h3>
          <p className="mt-1 text-sm text-slate-600">Record daily accounting transactions</p>
          <div className="mt-3 grid gap-3 lg:grid-cols-3">
            {quickActions.map(({ label, detail, icon: Icon, target }) => (
              <button key={label} type="button" onClick={() => onNavigate(target)}
                className="flex items-center gap-3 rounded-xl border border-slate-200 p-3 text-left hover:border-teal-400 hover:bg-teal-50/60 focus-visible:outline-2 focus-visible:outline-teal-700">
                <Icon size={20} aria-hidden className="box-content shrink-0 rounded-lg bg-teal-50 p-2.5 text-teal-700" />
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold text-primary">{label}</span>
                  <span className="block text-xs text-slate-600">{detail}</span>
                </span>
                <ArrowRight size={16} aria-hidden className="shrink-0 text-slate-500" />
              </button>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
