"use client";

import { formatFeeAmount, remainingFee, sumFeeAmounts } from "@/lib/feeAmounts";
import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import useSWR from "swr";
import {
  AlertTriangle, ArrowRight, BarChart3, Banknote, CalendarDays, Clock3,
  Coins, FileText, Receipt, Search, TrendingUp, UserPlus, Zap,
  type LucideIcon,
} from "lucide-react";
import toast from "react-hot-toast";
import { api } from "@/lib/api";
import { useAuth } from "@/hooks/useAuth";
import { groupReceipts, type Payment } from "@/features/fees/receipts/accountantReceipts";
import { BS_MONTH_NAMES, formatBSDateLong } from "@/lib/bsDate";

interface DailyTotals {
  amount: number;
  receipts: number;
}

type Methods = Record<string, number>;
type Period = "Today" | "This Month" | "This Year";

interface Collections {
  today: string;
  current: DailyTotals;
  previous: DailyTotals;
  trend: { date: string; amount: number }[];
  methodsToday: Methods;
  methodsByYear: Methods;
  methodsByMonth: Record<string, Methods>;
}

interface FeeMonth {
  month: string;
  expected: number;
  collected: number;
}

interface DefaulterSummary {
  totalDue: number;
  totalDefaulters: number;
  monthlyArrears: number;
}

const methodStyles: { name: string; color: string; codes: string[] }[] = [
  { name: "Cash", color: "#079855", codes: ["cash"] },
  { name: "Bank Transfer", color: "#2583dc", codes: ["bank", "bank transfer"] },
  { name: "Cheque", color: "#7652cf", codes: ["cheque", "check"] },
  { name: "Digital", color: "#edaa19", codes: ["online", "digital", "esewa", "fonepay"] },
];
const timestamp = new Intl.DateTimeFormat("en-NP", { timeZone: "Asia/Kathmandu", timeStyle: "short" });
const money = (value: number) => `Rs ${formatFeeAmount(value)}`;
const sumMethods = (methods: Methods) => sumFeeAmounts(Object.values(methods), amount => amount);

function methodName(value: string) {
  return methodStyles.find(({ codes }) => codes.includes(value.trim().toLowerCase()))?.name ?? value;
}

function comparison(current: number, previous: number, label: string) {
  if (previous === 0) return current > 0 ? label : null;
  const difference = Math.round((current - previous) / previous * 100);
  return `${difference > 0 ? "+" : ""}${difference}%`;
}

function Metric({ icon: Icon, title, value, detail, badge, tone }: {
  icon: LucideIcon;
  title: string;
  value: string;
  detail: string;
  badge?: string | null;
  tone: "green" | "blue" | "violet" | "red";
}) {
  const tones = {
    green: "border-emerald-100 bg-emerald-50/80 text-emerald-800 [&_.metric-accent]:bg-emerald-100",
    blue: "border-blue-100 bg-blue-50/80 text-blue-800 [&_.metric-accent]:bg-blue-100",
    violet: "border-violet-100 bg-violet-50/80 text-violet-800 [&_.metric-accent]:bg-violet-100",
    red: "border-rose-100 bg-rose-50/80 text-rose-800 [&_.metric-accent]:bg-rose-100",
  };
  return (
    <div className={`flex min-w-0 items-start gap-3 rounded-2xl border p-4 shadow-sm ${tones[tone]}`}>
      <div className="metric-accent rounded-xl p-2.5"><Icon size={22} aria-hidden /></div>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold text-slate-900">{title}</p>
        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
          <p className="text-2xl font-bold tabular-nums tracking-tight xl:text-[1.75rem]">{value}</p>
          {badge && <span className="metric-accent rounded-md px-2 py-0.5 text-xs font-semibold">{badge}</span>}
        </div>
        <p className="mt-1 text-xs text-slate-600 sm:text-sm">{detail}</p>
      </div>
    </div>
  );
}

function Panel({ title, icon: Icon, action, children, className = "" }: {
  title: string; icon?: LucideIcon; action?: ReactNode; children: ReactNode; className?: string;
}) {
  return (
    <section className={`card min-w-0 rounded-2xl p-4 shadow-sm sm:p-5 ${className}`}>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-lg font-bold text-primary">
          {Icon && <Icon size={20} aria-hidden />}{title}
        </h2>
        {action}
      </div>
      {children}
    </section>
  );
}

function PaymentBreakdown({ methods }: { methods: Methods }) {
  const totals = new Map(methodStyles.map(({ name }) => [name, 0]));
  for (const [key, value] of Object.entries(methods)) {
    const name = methodName(key);
    const bucket = totals.has(name) ? name : "Other";
    totals.set(bucket, (totals.get(bucket) ?? 0) + value);
  }

  const total = sumMethods(methods);
  const showRatio = total > 0 && [...totals.values()].every(amount => amount >= 0);
  let offset = 0;
  const parts = [...methodStyles, { name: "Other", color: "#64748b" }]
    .filter(({ name }) => totals.has(name))
    .map(({ name, color }) => {
      const amount = totals.get(name) ?? 0;
      const percent = showRatio ? amount / total * 100 : 0;
      const start = offset;
      offset += percent;
      return { name, color, amount, percent, start, end: offset };
    });
  const gradient = showRatio
    ? `conic-gradient(${parts.filter(({ amount }) => amount > 0).map(({ color, start, end }) => `${color} ${start}% ${end}%`).join(", ")})`
    : "#e2e8f0";

  return (
    <div className="flex flex-col items-center gap-4 sm:flex-row">
      <div className="grid size-32 shrink-0 place-items-center rounded-full p-4" style={{ background: gradient }}>
        <div className="grid size-full content-center rounded-full bg-white text-center">
          <strong className="text-sm text-primary">{money(total)}</strong>
          <span className="text-xs text-slate-500">Total</span>
        </div>
      </div>
      <ul className="w-full min-w-0 divide-y divide-slate-100 text-sm">
        {parts.map(({ name, color, amount, percent }) => (
          <li key={name} className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 py-1.5">
            <span className="flex items-center gap-2"><span className="size-3 rounded-sm" style={{ background: color }} />{name}</span>
            <span className="tabular-nums">{money(amount)}{showRatio && ` (${Math.round(percent)}%)`}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Trend({ values }: { values: Collections["trend"] }) {
  const highest = Math.max(0, ...values.map(({ amount }) => amount));
  const lowest = Math.min(0, ...values.map(({ amount }) => amount));
  const span = highest - lowest;
  const range = span > 0 ? 10 ** Math.floor(Math.log10(span / 4)) : 1;
  const top = Math.ceil(highest / range) * range;
  const bottom = Math.floor(lowest / range) * range;
  const y = (amount: number) => top > bottom ? 116 - 104 * (amount - bottom) / (top - bottom) : 116;
  const zero = y(0);
  const ticks = top > bottom ? [top, top * .75 + bottom * .25, (top + bottom) / 2, top * .25 + bottom * .75, bottom] : [0];
  const points = values.map(({ amount }, index) => ({ x: 16 + index * 72, y: y(amount) }));
  const line = points.map(({ x, y }) => `${x},${y}`).join(" ");
  return (
    <figure>
      <div className="flex items-stretch gap-2">
        <div aria-hidden className="flex w-10 shrink-0 flex-col justify-between py-1 text-right text-[10px] tabular-nums text-slate-500">
          {ticks.map((value) => <span key={value}>{formatFeeAmount(value)}</span>)}
        </div>
        <svg className="h-32 w-full min-w-0 overflow-visible" viewBox="0 0 464 128" preserveAspectRatio="none" role="img" aria-label="Daily fee collection in Nepalese rupees">
          {[12, 38, 64, 90, 116].map((y) => <line key={y} x1="0" x2="464" y1={y} y2={y} stroke="#e2e8f0" />)}
          <polygon points={`16,${zero} ${line} 448,${zero}`} fill="#d1fae5" />
          <polyline points={line} fill="none" stroke="#079855" strokeWidth="2" vectorEffect="non-scaling-stroke" />
          {points.map(({ x, y }, index) => <circle key={values[index].date} cx={x} cy={y} r="4" fill="#079855"><title>{formatBSDateLong(values[index].date)} · {money(values[index].amount)}</title></circle>)}
        </svg>
      </div>
      <div className="ml-12 grid grid-cols-7 text-center text-[10px] text-slate-600">
        {values.map(({ date, amount }) => {
          const [day, month] = formatBSDateLong(date).split(" ");
          return <span key={date} title={money(amount)}><span className="sr-only">{money(amount)} on </span>{day}<span className="hidden sm:inline"> {month.slice(0, 3)}</span></span>;
        })}
      </div>
    </figure>
  );
}

const reportUrl = (report: string) => `/accountant/reports?report=${report}`;
const quickActions = [
  { title: "Collect Fee", financeWrite: true, href: "/accountant/fees", icon: Banknote, tone: "text-emerald-600" },
  { title: "New Admission", href: "/accountant/admissions", icon: UserPlus, tone: "text-blue-700" },
  { title: "Find Student", href: "/accountant/students", icon: Search, tone: "text-blue-700" },
  { title: "Fee Defaulters", href: reportUrl("defaulters"), icon: AlertTriangle, tone: "text-red-600" },
  { title: "Create Receipt", financeWrite: true, href: "/accountant/fees", icon: Receipt, tone: "text-blue-700" },
  { title: "Fee Reports", href: "/accountant/reports", icon: BarChart3, tone: "text-blue-700" },
];

async function printReceipt(receiptNumber: string) {
  try {
    const [data, utils] = await Promise.all([
      api.get<import("@/lib/feePrintUtils").PrintableReceipt>(`/fees/receipt/${encodeURIComponent(receiptNumber)}`),
      import("@/lib/feePrintUtils"),
    ]);
    utils.printReceipt(data);
  } catch (error) {
    toast.error(error instanceof Error ? error.message : "Could not print receipt.");
  }
}

function ReceiptNumber({ number }: { number: string }) {
  return number === "—" ? number : (
    <button className="font-semibold text-blue-700 underline underline-offset-2" title="Print receipt" onClick={() => printReceipt(number)}>
      {number}
    </button>
  );
}

function FindReceipt() {
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  const trimmed = query.trim();
  useEffect(() => {
    const timer = setTimeout(() => setSearch(trimmed), 300);
    return () => clearTimeout(timer);
  }, [trimmed]);
  const ready = trimmed.length >= 2 && trimmed === search;
  const { data, error, isLoading } = useSWR<{ payments: Payment[] }>(
    ready ? `/accountant-reports/payment-history?dashboard=true&limit=10&search=${encodeURIComponent(search)}` : null
  );
  const receipts = data ? groupReceipts(data.payments) : [];
  return (
    <Panel title="Find Receipt" icon={Search}>
      <input className="input w-full" type="search" aria-label="Search receipts by receipt number or student name" placeholder="Receipt number or student name" value={query} onChange={(event) => setQuery(event.target.value)} />
      <div aria-live="polite">
        {ready && isLoading && <p className="mt-3 text-sm text-slate-500">Searching…</p>}
        {ready && error && <p className="mt-3 text-sm text-red-700">Receipt search is unavailable. Try again shortly.</p>}
        {ready && !error && data && receipts.length === 0 && <p className="mt-3 text-sm text-slate-500">No receipts found.</p>}
      </div>
      {ready && receipts.length > 0 && (
        <ul className="mt-3 divide-y divide-slate-100 text-sm">
          {receipts.map((receipt) => (
            <li key={receipt.id} className="flex flex-wrap justify-between gap-x-2 gap-y-1 py-2">
              <ReceiptNumber number={receipt.receiptNumber} />
              <span>{receipt.studentName}</span>
              <strong>{money(receipt.amount)}</strong>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

const reportLinkClass = "inline-flex items-center gap-1 text-sm font-medium text-blue-700 hover:underline";

export default function AccountantDashboardPage() {
  const { user } = useAuth();
  const year = useSWR<{ id: string; yearBS: string } | null>("/academic-years/active");
  const collections = useSWR<Collections>("/accountant-reports/dashboard-collections", { refreshInterval: 60_000 });
  const [selectedMonth, setSelectedMonth] = useState("");
  const [period, setPeriod] = useState<Period>("This Month");

  const cash = collections.data;
  const currentMonthKey = cash?.today.slice(0, 7) ?? "";
  const monthKey = selectedMonth || currentMonthKey;
  const monthNumber = Number(monthKey.slice(5));
  const monthName = BS_MONTH_NAMES[monthNumber - 1];
  const currentMonth = BS_MONTH_NAMES[Number(currentMonthKey.slice(5)) - 1];
  const monthLabel = `${monthName} ${monthKey.slice(0, 4)}`;
  const yearQuery = year.data ? `academicYearId=${encodeURIComponent(year.data.id)}` : "";
  const months = useSWR<{ months: FeeMonth[] }>(yearQuery && monthName
    ? `/accountant-reports/monthly-summary?${yearQuery}&month=${encodeURIComponent(monthName)}`
    : null);
  const defaulters = useSWR<{ summary: DefaulterSummary }>(yearQuery && currentMonth
    ? `/accountant-reports/defaulters?${yearQuery}&currentMonth=${encodeURIComponent(currentMonth)}&summaryOnly=true`
    : null);
  const history = useSWR<{ payments: Payment[] }>("/accountant-reports/payment-history?dashboard=true&limit=10");

  const currentFees = months.data?.months.find(({ month }) => month === monthName);
  const due = defaulters.data?.summary;
  const methodMonth = cash?.methodsByMonth[monthKey] ?? {};
  const methods = period === "Today" ? cash?.methodsToday : period === "This Year" ? cash?.methodsByYear : methodMonth;
  const rate = currentFees && currentFees.expected > 0 ? Math.round(currentFees.collected / currentFees.expected * 100) : null;
  const receipts = history.data ? groupReceipts(history.data.payments) : [];
  const currentExpected = months.data?.months.find(({ month }) => month === currentMonth)?.expected;
  const error = year.error || collections.error || months.error || defaulters.error || history.error;
  const retry = () => { void Promise.all([year.mutate(), collections.mutate(), months.mutate(), defaulters.mutate(), history.mutate()]); };

  return (
    <main className="mx-auto max-w-[96rem] space-y-5 px-4 py-5 sm:px-6 xl:px-8">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-3xl font-bold tracking-tight text-primary">Accountant Dashboard</h1>
          <p className="mt-1 text-sm text-slate-600">
            {year.data && `Academic Year: ${year.data.yearBS} · `}{cash ? formatBSDateLong(cash.today) : "Nepal time"}
          </p>
        </div>
        {cash && (
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex rounded-xl border border-slate-200 bg-white p-1 shadow-sm" role="group" aria-label="Payment breakdown period">
              {(["Today", "This Month", "This Year"] as const).map((option) => (
                <button key={option} type="button" aria-pressed={period === option} onClick={() => {
                  setPeriod(option);
                  if (option === "This Month") setSelectedMonth("");
                }} className={`rounded-lg px-3 py-2 text-xs font-semibold sm:text-sm ${period === option ? "bg-primary text-white" : "text-primary hover:bg-slate-100"}`}>
                  {option}
                </button>
              ))}
            </div>
            <label className="flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm font-medium text-primary shadow-sm">
              <CalendarDays size={18} aria-hidden />
              <select aria-label="Payment month" className="bg-transparent" value={monthKey} onChange={(event) => {
                setSelectedMonth(event.target.value);
                setPeriod("This Month");
              }}>
                {BS_MONTH_NAMES.slice(0, Number(currentMonthKey.slice(5))).map((name, index) => (
                  <option key={name} value={`${currentMonthKey.slice(0, 4)}/${String(index + 1).padStart(2, "0")}`}>{name} {currentMonthKey.slice(0, 4)}</option>
                ))}
              </select>
            </label>
          </div>
        )}
      </header>

      {error && <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
        <span>Some dashboard data could not be loaded.</span>
        <button type="button" className="font-semibold underline" onClick={retry}>Retry</button>
      </div>}
      {year.data === null && <p className="text-sm text-slate-600">Set an active academic year to see fee targets and outstanding balances.</p>}
      {(year.isLoading || collections.isLoading) && <p role="status" className="text-sm text-slate-600">Loading dashboard…</p>}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Metric icon={Coins} title="Today’s Collection" value={cash ? money(cash.current.amount) : "—"} detail={cash ? `vs. yesterday (${money(cash.previous.amount)})` : "Payments received today"} badge={cash && comparison(cash.current.amount, cash.previous.amount, "New collection")} tone="green" />
        <Metric icon={Receipt} title="Today’s Receipts" value={cash ? String(cash.current.receipts) : "—"} detail={cash ? `vs. yesterday (${cash.previous.receipts})` : "Receipts dated today"} badge={cash && comparison(cash.current.receipts, cash.previous.receipts, "New receipts")} tone="blue" />
        <Metric icon={Banknote} title={monthKey === currentMonthKey ? "This Month’s Collection" : `${monthName} Collection`} value={cash ? money(sumMethods(methodMonth)) : "—"} detail={cash ? `Payments received in ${monthLabel}` : "Payments received this month"} tone="violet" />
        <Metric icon={AlertTriangle} title="Total Outstanding" value={due ? money(due.totalDue) : "—"} detail={due ? `${due.totalDefaulters} students with a balance` : "Active academic year"} tone="red" />
      </div>

      <div className="grid items-stretch gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <Panel title={monthName ? `Monthly Fee Collection – ${monthLabel}` : "Monthly Fee Collection"} icon={TrendingUp} action={<Link href={reportUrl("monthly-summary")} className={reportLinkClass}>View Details <ArrowRight size={15} /></Link>}>
          <p className="mb-3 text-sm text-slate-500">Payments applied to {monthName ?? "the selected month’s"} fees</p>
          <div className="flex items-center gap-4">
            <progress aria-label="Monthly fee collection rate" max={100} value={Math.max(0, Math.min(rate ?? 0, 100))} className="h-3 w-full appearance-none overflow-hidden rounded-full bg-slate-200 [&::-webkit-progress-bar]:bg-slate-200 [&::-webkit-progress-value]:rounded-full [&::-webkit-progress-value]:bg-emerald-600 [&::-moz-progress-bar]:bg-emerald-600" />
            <strong className="text-emerald-700">{rate === null ? "—" : `${rate}%`}</strong>
          </div>
          <dl className="mt-5 grid grid-cols-2 gap-y-3 text-center text-sm sm:grid-cols-4 sm:divide-x sm:divide-slate-200">
            {[
              ["Expected", currentFees ? money(currentFees.expected) : "—", "text-primary"],
              ["Collected", currentFees ? money(currentFees.collected) : "—", "text-emerald-700"],
              ["Remaining", currentFees ? money(remainingFee(currentFees.expected, currentFees.collected)) : "—", "text-red-700"],
              ["Collection Rate", rate === null ? "—" : `${rate}%`, "text-primary"],
            ].map(([label, value, color]) => (
              <div key={label} className="px-2"><dt className="text-slate-600">{label}</dt><dd className={`mt-1 text-lg font-bold ${color}`}>{value}</dd></div>
            ))}
          </dl>
        </Panel>

        <Panel title="Collection by Payment Method" action={cash && <span className="text-xs text-slate-600">{period === "Today" ? "Today" : period === "This Year" ? `${cash.today.slice(0, 4)} BS` : monthLabel}</span>}>
          {methods && cash ? <PaymentBreakdown methods={methods} /> : <p className="text-sm text-slate-500">Payment breakdown unavailable.</p>}
        </Panel>

        <div className="grid min-w-0 gap-4 lg:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
          <Panel title="Collection Trend" icon={TrendingUp} action={<span className="text-xs text-slate-600">Last 7 days</span>}>
            {cash ? <Trend values={cash.trend} /> : <p className="text-sm text-slate-500">Collection trend unavailable.</p>}
          </Panel>
          <Panel title="Fee Summary" icon={FileText}>
            <dl className="divide-y divide-slate-100 border-y border-slate-100 text-sm">
              {[
                ["Current Month Expected", currentExpected === undefined ? "—" : money(currentExpected)],
                ["Prior Months’ Scheduled Arrears", due ? money(due.monthlyArrears) : "—"],
                ["Total Outstanding", due ? money(due.totalDue) : "—"],
                ["Students with a Balance", due ? String(due.totalDefaulters) : "—"],
              ].map(([label, value], index) => (
                <div key={label} className="flex justify-between gap-2 py-2.5">
                  <dt className="text-slate-700">{label}</dt><dd className={`shrink-0 font-semibold ${index >= 2 ? "text-red-700" : "text-primary"}`}>{value}</dd>
                </div>
              ))}
            </dl>
          </Panel>
        </div>

        <Panel title="Quick Actions" icon={Zap}>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {quickActions.filter(action => !action.financeWrite || user?.role === "ACCOUNTANT").map(({ title, href, icon: Icon, tone }) => (
              <Link key={title} href={href} className="flex min-h-[4.5rem] flex-col items-center justify-center gap-2 rounded-xl border border-slate-200 bg-slate-50 p-2 text-center text-xs font-medium text-primary transition-colors hover:bg-blue-50 sm:text-sm">
                <Icon size={20} className={tone} aria-hidden />{title}
              </Link>
            ))}
          </div>
        </Panel>

        <Panel title="Recent Fee Receipts" icon={Clock3} action={<Link href="/accountant/receipts" className={reportLinkClass}>View All Receipts <ArrowRight size={15} /></Link>}>
          {receipts.length > 0 ? (
            <div className="overflow-x-auto rounded-lg border border-slate-100">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-100 text-xs text-slate-700">
                  <tr>{["Receipt No.", "Student", "Class", "Particulars", "Payment Mode", "Amount", "Payment Date"].map((label) => <th key={label} scope="col" className="whitespace-nowrap px-3 py-2 font-semibold">{label}</th>)}</tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {receipts.map((receipt) => (
                    <tr key={receipt.id} className="hover:bg-slate-50">
                      <td className="whitespace-nowrap px-3 py-2.5"><ReceiptNumber number={receipt.receiptNumber} /></td>
                      <td className="whitespace-nowrap px-3 py-2.5 font-medium">{receipt.studentName}</td>
                      <td className="whitespace-nowrap px-3 py-2.5">{receipt.className} {receipt.section}</td>
                      <td className="min-w-32 px-3 py-2.5">{receipt.particulars.join(", ")}</td>
                      <td className="whitespace-nowrap px-3 py-2.5"><span className="rounded-md bg-emerald-50 px-2 py-1 text-xs font-medium text-emerald-800">{methodName(receipt.paymentMethod)}</span></td>
                      <td className="whitespace-nowrap px-3 py-2.5 font-semibold">{money(receipt.amount)}</td>
                      <td className="whitespace-nowrap px-3 py-2.5">
                        {formatBSDateLong(receipt.paymentDate.replaceAll("-", "/"))}
                        <span className="block text-xs text-slate-500">Recorded {timestamp.format(new Date(receipt.createdAt))}</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <p className="text-sm text-slate-500">{history.error ? "Recent receipts unavailable." : history.isLoading ? "Loading receipts…" : "No recent fee receipts."}</p>}
        </Panel>

        <FindReceipt />
      </div>
    </main>
  );
}
