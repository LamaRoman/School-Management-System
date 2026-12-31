"use client";

import { formatFeeAmount, remainingFee, sumFeeAmounts } from "@/lib/feeAmounts";
import { useState, type ReactNode } from "react";
import Link from "next/link";
import useSWR from "swr";
import {
  AlertTriangle, BarChart3, Banknote, CalendarDays, Clock3,
  Coins, Receipt, Search, TrendingUp, Wallet, ChevronLeft, ChevronRight, Plus,
  type LucideIcon,
} from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { usePendingPaymentProofs, PAYMENT_PROOFS_HREF } from "@/features/parentPortal/usePendingPaymentProofs";
import { useSchoolSubscription } from "@/hooks/useSchoolSubscription";
import { canRead, canWrite, featureForPath } from "@/features/subscriptions/subscriptionTypes";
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
  totalStudents?: number;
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
  if(value==="STUDENT_CREDIT")return "Student refund credit";
  return methodStyles.find(({ codes }) => codes.includes(value.trim().toLowerCase()))?.name ?? value;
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
  { title: "Find receipt", href: "/accountant/receipts", icon: Receipt },
  { title: "Find student", href: "/accountant/students", icon: Search },
  { title: "Fee defaulters", href: reportUrl("defaulters"), icon: AlertTriangle },
  { title: "Fee reports", href: "/accountant/reports", icon: BarChart3 },
];

function ReceiptNumber({ number }: { number: string }) {
  return number === "—" ? number : (
    <Link className="font-semibold text-teal-700 hover:underline" title="View receipt" href={`/accountant/receipts?receipt=${encodeURIComponent(number)}`}>
      {number}
    </Link>
  );
}

const reportLinkClass = "inline-flex items-center gap-1 text-sm font-medium text-teal-700 hover:underline";

export default function AccountantDashboardPage() {
  const { user } = useAuth();
  const school = useSWR<{ name: string }>("/school");
  const { data: subscription } = useSchoolSubscription();
  const pendingProofs=usePendingPaymentProofs(user?.role==="ACCOUNTANT"&&user.emailVerified===true&&canRead(subscription,"PARENT_PORTAL"));
  const showAdvanced = canRead(subscription, "ADVANCED_FEES");
  const canCollect = canWrite(subscription, "BASIC_FEES") && (user?.role === "ADMIN" && subscription?.plan === "BASIC" || user?.role === "ACCOUNTANT" && canWrite(subscription, "ACCOUNTANT"));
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
  const defaulters = useSWR<{ summary: DefaulterSummary }>(showAdvanced && yearQuery && currentMonth
    ? `/accountant-reports/defaulters?${yearQuery}&currentMonth=${encodeURIComponent(currentMonth)}&summaryOnly=true`
    : null);
  const [receiptPage,setReceiptPage]=useState(1);
  const receiptPageSize=10;
  const history = useSWR<{ payments: Payment[]; hasMore:boolean }>(`/accountant-reports/payment-history?dashboard=true&limit=${receiptPageSize}&page=${receiptPage}`);

  const currentFees = months.data?.months.find(({ month }) => month === monthName);
  const due = defaulters.data?.summary;
  const methodMonth = cash?.methodsByMonth[monthKey] ?? {};
  const methods = period === "Today" ? cash?.methodsToday : period === "This Year" ? cash?.methodsByYear : methodMonth;
  const rate = currentFees && currentFees.expected > 0 ? Math.round(currentFees.collected / currentFees.expected * 100) : null;
  const receipts = history.data ? groupReceipts(history.data.payments) : [];
  const error = school.error || year.error || collections.error || months.error || defaulters.error || history.error;
  const retry = () => { void Promise.all([school.mutate(), year.mutate(), collections.mutate(), months.mutate(), defaulters.mutate(), history.mutate()]); };

  const feeMonthLabel = monthName ?? "the selected month";
  const allowedActions = quickActions.filter(action => canRead(subscription, featureForPath(action.href.split("?")[0])));
  const greeting = user?.role === "ADMIN" ? "Welcome, School Admin" : "Welcome, Accountant";
  return (
    <main className="mx-auto max-w-[96rem] space-y-4 px-4 py-5 sm:px-6 xl:px-8">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          {school.data?.name && <p className="text-sm font-semibold text-slate-600">{school.data.name}</p>}
          <h1 className="mt-1 font-sans text-3xl font-bold tracking-tight text-slate-900">{greeting}</h1>
          <p className="mt-1.5 text-sm text-slate-600">{year.data && `Academic year ${year.data.yearBS} B.S. · `}{cash ? formatBSDateLong(cash.today) : "Nepal time"}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {cash && <label className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-sm font-medium text-slate-700"><CalendarDays size={17} aria-hidden/><select aria-label="Payment month" className="bg-transparent" value={monthKey} onChange={event=>{setSelectedMonth(event.target.value);setPeriod("This Month");}}>{BS_MONTH_NAMES.slice(0, Number(currentMonthKey.slice(5))).map((name,index)=><option key={name} value={`${currentMonthKey.slice(0,4)}/${String(index+1).padStart(2,"0")}`}>{name} {currentMonthKey.slice(0,4)}</option>)}</select></label>}
          {canRead(subscription,"BASIC_FEES") && <Link href="/accountant/fees" className={canCollect?"btn-primary":"btn-outline"}>{canCollect?<Plus size={17}/>:<Banknote size={17}/>} {canCollect?"Collect fee":"Fee overview"}</Link>}
        </div>
      </header>
      {!!pendingProofs.data?.pendingCount && <section role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-amber-950 sm:p-5"><div className="flex items-start gap-3"><span className="rounded-lg bg-amber-100 p-2 text-amber-800"><AlertTriangle size={22}/></span><div><h2 className="text-lg font-bold">{pendingProofs.data.pendingCount} {pendingProofs.data.pendingCount===1?"payment awaiting verification":"payments awaiting verification"}</h2><p className="mt-1 text-sm">{money(Number(pendingProofs.data.pendingAmount))} submitted · Not yet included in collected fees.</p></div></div><Link href={PAYMENT_PROOFS_HREF} className="rounded-lg bg-amber-800 px-4 py-2 text-sm font-semibold text-white hover:bg-amber-900">Review payments <span aria-hidden>›</span></Link></section>}
      {pendingProofs.error&&!pendingProofs.data&&<p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900" role="alert">Payment verification status unavailable. <button className="underline" onClick={()=>void pendingProofs.mutate()}>Retry</button></p>}
      {error && <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"><span>Some dashboard data could not be loaded.</span><button type="button" className="font-semibold underline" onClick={retry}>Retry</button></div>}
      {year.data === null && <p className="text-sm text-slate-600">Set an active academic year to see fee targets and outstanding balances.</p>}
      {(year.isLoading||collections.isLoading) && <p role="status" className="text-sm text-slate-600">Loading dashboard…</p>}
      <div className={`grid gap-4 ${showAdvanced?"sm:grid-cols-2 xl:grid-cols-[minmax(0,1.8fr)_minmax(0,1fr)_minmax(0,1fr)]":"sm:grid-cols-1"}`}>
        <section className={`min-w-0 rounded-xl border border-[#115e59] bg-[#115e59] p-4 text-white sm:p-5 ${showAdvanced?"sm:col-span-2 xl:col-span-1":""}`}>
          <p className="flex items-center gap-2 text-sm font-semibold text-[#d5f2ed]"><Coins size={18} aria-hidden/>Today’s net cash collection</p>
          <p className="mt-2 text-3xl font-bold tracking-tight tabular-nums text-white break-words">{cash?money(cash.current.amount):"—"}</p>
          <div className="mt-4 grid grid-cols-[minmax(0,1fr)_auto] gap-3 border-t border-white/20 pt-3">
            <div><p className="text-sm font-medium text-[#d5f2ed]">{monthKey===currentMonthKey?"This month’s cash collection":`${feeMonthLabel} cash collection`}</p><p className="mt-1 text-xl font-bold tabular-nums text-white break-words">{cash?money(sumMethods(methodMonth)):"—"}</p><p className="mt-1 text-xs text-[#d5f2ed]">By payment date</p></div>
            <div className="text-right"><p className="text-sm font-medium text-[#d5f2ed]">Today’s receipts</p><p className="mt-1 text-xl font-bold tabular-nums text-white">{cash?cash.current.receipts:"—"}</p></div>
          </div>
        </section>
        {showAdvanced && <>
          <section className="min-w-0 rounded-xl border border-slate-200 bg-white p-4 sm:p-5"><p className="flex items-center gap-2.5 text-sm font-semibold text-slate-700"><span className="rounded-lg bg-teal-50 p-2 text-teal-700"><Wallet size={19}/></span>Outstanding fees</p><p className="mt-3 text-2xl font-bold tracking-tight tabular-nums text-slate-900 break-words">{due?money(due.totalDue):"—"}</p><p className="mt-2 text-sm text-slate-600">{due?`${due.totalDefaulters}${due.totalStudents===undefined?"":` of ${due.totalStudents}`} students have dues`:"Active academic year"}</p><Link href={reportUrl("defaulters")} className={`${reportLinkClass} mt-3`}>View fee defaulters <ChevronRight size={15}/></Link></section>
          <section className="min-w-0 rounded-xl border border-slate-200 bg-white p-4 sm:p-5"><p className="flex items-center gap-2.5 text-sm font-semibold text-slate-700"><span className="rounded-lg bg-amber-50 p-2 text-amber-700"><Clock3 size={19}/></span>Prior-month arrears</p><p className="mt-3 text-2xl font-bold tracking-tight tabular-nums text-slate-900 break-words">{due?money(due.monthlyArrears):"—"}</p><p className="mt-2 text-sm text-slate-600">Unpaid monthly fees before {currentMonth??"this month"}</p><Link href={reportUrl("defaulters")} className={`${reportLinkClass} mt-3`}>Review overdue balances <ChevronRight size={15}/></Link></section>
        </>}
      </div>
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
        <section className="min-w-0 rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
          <div className="flex flex-wrap items-start justify-between gap-2"><div><h2 className="font-sans text-lg font-bold text-slate-900">Fees paid toward {feeMonthLabel}</h2><p className="mt-1 text-sm text-slate-600">Fee period · separate from cash collection</p></div><span className="rounded-md bg-teal-50 px-2.5 py-1.5 text-xs font-semibold text-teal-800">{rate===null?"—":`${rate}% collected`}</span></div>
          <progress aria-label="Monthly fee collection rate" max={100} value={Math.max(0,Math.min(rate??0,100))} className="mt-4 h-2.5 w-full appearance-none overflow-hidden rounded-full bg-slate-200 [&::-webkit-progress-bar]:bg-slate-200 [&::-webkit-progress-value]:rounded-full [&::-webkit-progress-value]:bg-teal-700 [&::-moz-progress-bar]:bg-teal-700"/>
          <dl className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3 sm:divide-x sm:divide-slate-200">{[[`Paid toward ${feeMonthLabel}`,currentFees?money(currentFees.collected):"—","text-teal-700"],["Remaining",currentFees?money(remainingFee(currentFees.expected,currentFees.collected)):"—","text-amber-800"],["Expected",currentFees?money(currentFees.expected):"—","text-slate-900"]].map(([label,value,tone],idx)=><div key={label} className={idx?"sm:pl-3":""}><dt className="text-xs text-slate-600">{label}</dt><dd className={`mt-1 text-lg font-bold tabular-nums break-words ${tone}`}>{value}</dd></div>)}</dl>
          {showAdvanced && <Link href={reportUrl("monthly-summary")} className={`${reportLinkClass} mt-4`}>View monthly summary <ChevronRight size={15}/></Link>}
        </section>
        <section className="min-w-0 rounded-xl border border-slate-200 bg-white p-4 sm:p-5"><h2 className="font-sans text-lg font-bold text-slate-900">Quick actions</h2><p className="mt-1 text-sm text-slate-600">Frequently used finance tasks</p><div className="mt-4 grid gap-2 sm:grid-cols-2">{allowedActions.map(({title,href,icon:Icon})=><Link key={title} href={href} className="flex min-h-12 min-w-0 items-center gap-2 rounded-lg border border-slate-200 px-2.5 py-2 text-sm font-semibold text-slate-700 hover:bg-[#e4f2ee]"><span className="shrink-0 rounded-md bg-teal-50 p-2 text-teal-700"><Icon size={18}/></span><span className="min-w-0 flex-1">{title}</span><ChevronRight size={15} className="shrink-0 text-slate-400"/></Link>)}</div></section>
      </div>
      <section className="overflow-hidden rounded-xl border border-slate-200 bg-white"><div className="flex flex-wrap items-center justify-between gap-2 px-4 py-4 sm:px-5"><div><h2 className="font-sans text-lg font-bold text-slate-900">Recent receipts</h2><p className="mt-1 text-sm text-slate-600">Latest transactions across the school</p></div><Link href="/accountant/receipts" className={reportLinkClass}>View all receipts <ChevronRight size={15}/></Link></div>
        {receipts.length? <div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead className="border-y border-slate-200 bg-[#f5f7fa] text-xs text-slate-600"><tr>{["Receipt number","Student","Class","Particulars","Method","Payment date","Amount"].map((label,i)=><th key={label} scope="col" className={`whitespace-nowrap px-3 py-2.5 font-semibold ${i===6?"text-right":""}`}>{label}</th>)}</tr></thead><tbody className="divide-y divide-slate-100">{receipts.map(receipt=><tr key={receipt.id} className="hover:bg-[#f3f9f7]"><td className="whitespace-nowrap px-3 py-3"><ReceiptNumber number={receipt.receiptNumber}/></td><td className="whitespace-nowrap px-3 py-3 font-semibold text-slate-800">{receipt.studentName}</td><td className="whitespace-nowrap px-3 py-3 text-slate-600">{receipt.className} {receipt.section}</td><td className="min-w-32 px-3 py-3 text-slate-600">{receipt.particulars.join(", ")}</td><td className="whitespace-nowrap px-3 py-3"><span className="rounded-md bg-slate-100 px-2 py-1 text-xs font-medium text-slate-700">{methodName(receipt.paymentMethod)}</span></td><td className="whitespace-nowrap px-3 py-3 text-slate-600" title={`Recorded ${timestamp.format(new Date(receipt.createdAt))}`}>{formatBSDateLong(receipt.paymentDate.replaceAll("-","/"))}</td><td className="whitespace-nowrap px-3 py-3 text-right font-bold tabular-nums text-slate-900">{money(receipt.amount)}</td></tr>)}</tbody></table></div>:<p className="p-5 text-sm text-slate-600">{history.error?"Recent receipts unavailable.":history.isLoading?"Loading receipts…":"No recent fee receipts."}</p>}
        {history.data&&!history.error&&<nav aria-label="Recent receipts pagination" className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 px-4 py-3 text-sm"><span className="text-slate-600" aria-live="polite">{receipts.length?`Showing ${(receiptPage-1)*receiptPageSize+1}–${(receiptPage-1)*receiptPageSize+receipts.length} receipts`:"No receipts"}</span><div className="flex items-center gap-2"><button type="button" className="btn-outline text-xs" disabled={receiptPage===1} onClick={()=>setReceiptPage(p=>Math.max(1,p-1))}><ChevronLeft size={15}/> Previous</button><span className="text-slate-600">Page {receiptPage}</span><button type="button" className="btn-outline text-xs" disabled={!history.data.hasMore||history.isLoading} onClick={()=>setReceiptPage(p=>p+1)}>Next <ChevronRight size={15}/></button></div></nav>}
      </section>
      <details className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5"><summary className="cursor-pointer font-semibold text-slate-700">Collection details and trends</summary><div className="mt-4 flex flex-wrap items-center gap-2" role="group" aria-label="Payment breakdown period">{(["Today","This Month","This Year"] as const).map(option=><button key={option} type="button" aria-pressed={period===option} onClick={()=>{setPeriod(option);if(option==="This Month")setSelectedMonth("");}} className={`rounded-lg px-3 py-2 text-sm font-semibold ${period===option?"bg-teal-700 text-white":"bg-slate-100 text-slate-700 hover:bg-[#e4f2ee]"}`}>{option}</button>)}</div><div className="mt-4 grid gap-4 xl:grid-cols-2"><Panel title="Collection by payment method" action={cash&&<span className="text-xs text-slate-600">{period==="Today"?"Today":period==="This Year"?`${cash.today.slice(0,4)} BS`:monthLabel}</span>}>{methods&&cash?<PaymentBreakdown methods={methods}/>:<p className="text-sm text-slate-600">Payment breakdown unavailable.</p>}</Panel><Panel title="Collection trend" icon={TrendingUp} action={<span className="text-xs text-slate-600">Last 7 days</span>}>{cash?<Trend values={cash.trend}/>:<p className="text-sm text-slate-600">Collection trend unavailable.</p>}</Panel></div></details>
    </main>
  );
}
