import useSWR from "swr";
import { ArrowLeftRight, ArrowRight, ArrowUpRight, Banknote, Landmark } from "lucide-react";
import { formatBSDateLong, getTodayBS } from "@/lib/bsDate";
import { signedMoney } from "./presentation";
import { isLiquid, type Ledger } from "./ledgers";
import type { Navigation } from "./AccountingNavigation";

const quickActions = [
  { label: "Record Expense", icon: ArrowUpRight, target: { view: "voucher", voucherKind: "PAYMENT" } },
  { label: "Transfer Funds", icon: ArrowLeftRight, target: { view: "voucher", voucherKind: "CONTRA" } },
] as const satisfies ReadonlyArray<{ label: string; icon: typeof ArrowRight; target: Navigation }>;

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

export function AccountingOverview({ onNavigate, onStatement, readOnly }: {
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
