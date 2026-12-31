import type { manualVoucherTypes as types } from "./presentation";

export type Kind = keyof typeof types;

export type View = "overview" | "chart" | "voucher" | "journals" | "stock" | "purchases" | "sales" | "reports" | "bills" | "reconciliation" | "feeRecognition";

export type Navigation =
  | { view: "voucher"; voucherKind?: Kind }
  | { view: "reports"; report?: "ledger" }
  | { view: "bills"; billsSide?: "payable" | "receivable" }
  | { view: Exclude<View, "voucher" | "reports" | "bills"> };

const sections = [
  { label: "Overview", entry: "overview", pages: [{ view: "overview", label: "Overview" }] },
  { label: "Books", entry: "journals", pages: [
    { view: "journals", label: "Day Book" },
    { view: "voucher", label: "New Voucher" },
    { view: "chart", label: "Chart of Accounts" },
  ] },
  { label: "Inventory", entry: "stock", pages: [
    { view: "stock", label: "Stock" },
    { view: "purchases", label: "Purchases" },
    { view: "sales", label: "Sales" },
  ] },
  { label: "Month-end", entry: "feeRecognition", pages: [
    { view: "feeRecognition", label: "Fee Recognition" },
    { view: "reconciliation", label: "Bank Reconciliation" },
  ] },
  { label: "Reports", entry: "reports", pages: [
    { view: "reports", label: "Accounting Reports" },
    { view: "bills", label: "Bills Payable & Receivable" },
  ] },
] as const satisfies ReadonlyArray<{ label: string; entry: View; pages: readonly { view: View; label: string }[] }>;

export function AccountingNavigation({ view, readOnly, onNavigate }: {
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
