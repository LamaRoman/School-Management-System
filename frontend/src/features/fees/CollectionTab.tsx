import { ReceiptDocument } from "./receipts/ReceiptDocument";
import { FeeEmailDialog } from "./FeeEmailDialog";
import { FeeWhatsAppDialog } from "./FeeWhatsAppDialog";
import DataState from "@/components/ui/DataState";
import { allocateCollection, formatFeeAmount, remainingFee, sumFeeAmounts } from "@/lib/feeAmounts";
import type { PrintableNotice, PrintableReceipt } from "@/lib/feePrintUtils";
import { useState, useRef } from "react";
import useSWR, { useSWRConfig } from "swr";
import { api, ApiResponseError } from "@/lib/api";
import toast from "react-hot-toast";
import { Printer, X, Receipt, ArrowLeft, ChevronRight, FileText, Check, Send } from "lucide-react";
import { BS_MONTH_NAMES, getCurrentBSMonthName, getTodayBS } from "@/lib/bsDate";
import BSDatePicker from "@/components/ui/BSDatePicker";
import { useConfirm } from "@/components/ui/ConfirmDialog";
import type { Grade, FeeLedgerLine, LedgerData } from "./feeTypes";
import { studentLedgerPath } from "./feePaths";
import { StudentCreditCard } from "./StudentCreditCard";
import { StudentStockPanel } from "./StudentStockPanel";
import { CancelStockIssueButton } from "./CancelStockIssueButton";

interface StudentOverview { beforeFeeStart?: boolean; id: string; name: string; rollNo?: number; totalDueUpToNow: number; totalPaid: number; paidAgainstDue?: number; balance: number; paidUpTo: string; pendingMonths: number }

function ScholarshipReduction({ fee }: { fee: FeeLedgerLine }) {
  if (fee.originalAmount === undefined || fee.originalAmount <= fee.amount) return null;
  return <span className="block text-xs font-medium text-emerald-700">
    Scholarship −Rs {formatFeeAmount(remainingFee(fee.originalAmount, fee.amount))} from Rs {formatFeeAmount(fee.originalAmount)}
  </span>;
}

export function CollectionTab({ activeYear, grades, initialStudentId, readOnly, canIssueNotices, canSendNotices, canIssueStock, canUseCredit }: { activeYear: { id: string }; grades: Grade[]; initialStudentId: string | null; readOnly: boolean; canIssueNotices: boolean; canSendNotices: boolean; canIssueStock: boolean; canUseCredit:boolean }) {
  const [selectedGrade, setSelectedGrade] = useState("");
  const [selectedSection, setSelectedSection] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [externalReceipt, setExternalReceipt] = useState("");
  const [partial, setPartial] = useState("");
  const [currentMonth, setCurrentMonth] = useState(getCurrentBSMonthName);

  // Payment
  const [payMonths, setPayMonths] = useState<string[]>([]);
  const [payFixed, setPayFixed] = useState<{ categoryId: string; amount: number }[]>([]);
  const [paymentDate, setPaymentDate] = useState(getTodayBS);
  const [paymentMethod, setPaymentMethod] = useState("CASH");
  const [receivedFrom, setReceivedFrom] = useState("");
  const [saving, setSaving] = useState(false);
  const [receipt, setReceipt] = useState<{ receiptNumber: string; totalAmount: number; studentName: string; paymentDate: string; usedCredit?:boolean } | null>(null);
  const paymentRequest = useRef<{ signature: string; key: string } | null>(null);
  const paymentPending = useRef(false);
  const confirm = useConfirm();
  const { mutate } = useSWRConfig();
  const { data: printableReceipt, error: printError, mutate: retryReceipt } = useSWR<PrintableReceipt>(
    receipt ? `/fees/receipt/${encodeURIComponent(receipt.receiptNumber)}` : null,
  );
  const [openStudentId, setOpenStudentId] = useState(initialStudentId);

  const [printing, setPrinting] = useState(false);
  const [sending, setSending] = useState(false);
  const noticePending = useRef(false);
  const noticeRequest = useRef<{signature: string; key: string} | null>(null);
  async function printNotices(mode: "single" | "compact" | "individual") {
    if (printing || (mode === "single" ? !openStudentId : !selectedSection)) return;
    setPrinting(true);
    try {
      const print = await import("@/lib/feePrintUtils");
      const query = new URLSearchParams({academicYearId: activeYear.id, month: currentMonth, headerOnly: "1"});
      const decorate = (invoice: PrintableNotice) => ({ ...invoice, paymentNotice: canIssueNotices, dueDate: canIssueNotices ? dueDate || null : null, noticeDate: getTodayBS() });
      if (mode === "single") {
        const invoice = await api.get<PrintableNotice>(`/fees/invoice/${openStudentId}?${query}`);
        print.printInvoice(decorate(invoice));
      } else {
        query.set("sectionId", selectedSection);
        const invoices = await api.get<PrintableNotice[]>(`/fees/invoices-bulk?${query}`);
        if (!invoices.length) return toast.error("No fee notices");
        print.printBulkInvoices(invoices.map(decorate), mode);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to prepare notices.");
    } finally {
      setPrinting(false);
    }
  }

  async function sendNotices(single: boolean) {
    if (!canSendNotices || noticePending.current || (single ? !openStudentId : !selectedSection)) return;
    const target = single ? { studentId: openStudentId! } : {sectionId: selectedSection};
    const payload = { ...target, academicYearId: activeYear.id, month: currentMonth, dueDate: dueDate || undefined };
    noticePending.current = true;
    try {
      const confirmed = await confirm({title: single ? "Send fee notice to linked parent(s)?" : "Send fee notices to this class section?", message: "Uses current balances for " + currentMonth + ". Students without linked active parents or outstanding fees are skipped. No fee will be charged.", confirmLabel: "Send"});
      if (!confirmed) return;
      setSending(true);
      const signature=JSON.stringify(payload);
      if (noticeRequest.current?.signature!==signature) noticeRequest.current={signature,key:crypto.randomUUID()};
      const result=await api.post<{sent:number;unlinked:number;settled:number;replayed:boolean}>("/parent-portal/management/fee-notices",{...payload,requestKey:noticeRequest.current.key});
      noticeRequest.current=null;
      const message=result.replayed ? "Already sent: "+result.sent+" deliveries." : result.sent+" sent · "+result.unlinked+" without linked parents · "+result.settled+" with no fees due";
      if (result.sent) toast.success(message); else toast(message);
      await mutate(k=>typeof k==="string"&&k.includes("/parent-portal/management/fee-notices"));
    } catch(err) { toast.error(err instanceof Error ? err.message : "Could not send fee notices."); }
    finally {noticePending.current=false;setSending(false);}
  }

  // Sections come from the grade list already in hand — no fetch needed.
  const sections = grades.find((g) => g.id === selectedGrade)?.sections ?? [];

  // Section and month are both part of the overview's identity, so they are one
  // key rather than two request streams that could supersede each other.
  const { data: overviewData, isLoading: loadingOverview, error: overviewError, mutate: reloadOverview } = useSWR<{ students: StudentOverview[] }>(
    selectedSection
      ? `/fees/section-overview?sectionId=${selectedSection}&academicYearId=${activeYear.id}&currentMonth=${currentMonth}`
      : null
  );
  const overview: StudentOverview[] = overviewData?.students ?? [];

  // Collect posts `ledger.student.id` with amounts read off `ledger.monthGrid`, so
  // the ledger on screen must be the student whose row was clicked. Keying it by
  // student closes the window where a payment could be taken against the student
  // the operator had just navigated away from.
  const { data: ledger, error: ledgerError, isLoading: loadingLedger, mutate: reloadLedger } = useSWR<LedgerData>(
    openStudentId ? studentLedgerPath(openStudentId, activeYear.id) : null
  );

  // Reset only on navigation. A background refresh must preserve the payment draft.
  function openLedger(studentId: string) {
    setPayMonths([]); setPayFixed([]);
    setPartial(""); setExternalReceipt("");
    setPaymentDate(getTodayBS()); setPaymentMethod("CASH");
    setReceivedFrom("");
    setOpenStudentId(studentId);
  }

  const handleGradeChange = (id: string) => {
    setSelectedGrade(id); setSelectedSection(""); setOpenStudentId(null); setReceipt(null);
  };

  const handleSectionChange = (sectionId: string) => {
    setSelectedSection(sectionId); setOpenStudentId(null); setReceipt(null);
  };

  const handleMonthChange = (month: string) => setCurrentMonth(month);

  const handleOpenLedger = (studentId: string) => {
    setReceipt(null);
    openLedger(studentId);
  };

  const handleCloseLedger = () => { setOpenStudentId(null); setReceipt(null); };

  const togglePayMonth = (month: string) => {
    setPartial("");
    setPayMonths((prev) => prev.includes(month) ? prev.filter((m) => m !== month) : [...prev, month]);
  };

  const togglePayFixed = (categoryId: string, amount: number) => {
    setPartial("");
    setPayFixed((prev) => prev.some((f) => f.categoryId === categoryId) ? prev.filter((f) => f.categoryId !== categoryId) : [...prev, { categoryId, amount }]);
  };

  const calendarMonthIndex = BS_MONTH_NAMES.indexOf(getCurrentBSMonthName()) + 1;
  const selectedMonths = (ledger?.monthGrid ?? [])
    .filter(({ month }) => payMonths.includes(month))
    .map(({ month, monthIndex, categories }) => ({
      month,
      inAdvance: monthIndex > calendarMonthIndex,
      items: categories.filter(({ amount, paid }) => amount > paid)
        .map(({ categoryId, amount, paid }) => ({ feeCategoryId: categoryId, amount: remainingFee(amount, paid), paidMonth: month })),
    }))
    .filter(({ items }) => items.length > 0);
  const visibleFixedFees=(ledger?.fixedFees??[]).filter(fee=>fee.frequency!=="STOCK"||fee.amount>0);
  const selectedFixed = payFixed.flatMap(({ categoryId }) => (ledger?.fixedFees ?? [])
    .filter(fee => fee.categoryId === categoryId && fee.amount > fee.paid)
    .map(fee => ({ label: fee.categoryName, feeCategoryId: categoryId, amount: remainingFee(fee.amount, fee.paid) })));
  const selectedItems = [
    ...selectedMonths.flatMap((month) => month.items),
    ...selectedFixed.map(({ feeCategoryId, amount }) => ({ feeCategoryId, amount })),
  ];
  const selectedTotal = sumFeeAmounts(selectedItems, item => item.amount);
  const creditBalance=Number(ledger?.studentCredit?.balance??0);
  const usesCredit=paymentMethod==="STUDENT_CREDIT";
  const maximum=usesCredit?Math.min(selectedTotal,creditBalance):selectedTotal;
  const paymentTotal = partial ? (Number.isFinite(Number(partial)) ? Number(partial) : 0) : maximum;
  const invalidAmount = !(paymentTotal > 0 && paymentTotal <= maximum) || (usesCredit&&!canUseCredit) ||
    (!!partial && !/^\d+(?:\.\d{1,2})?$/.test(partial));
  const items = allocateCollection(selectedItems, invalidAmount ? 0 : paymentTotal);

  const handleCollect = async () => {
    if (readOnly || !ledger || !paymentDate || loadingLedger || paymentPending.current) return;
    if (invalidAmount) return toast.error("Enter an amount within the selected balance, with up to two decimal places.");
    if (items.length === 0) { toast.error("Select months or fees to collect"); return; }

    const payload = { studentId: ledger.student.id, academicYearId: activeYear.id, paymentDate:usesCredit?getTodayBS():paymentDate, paymentMethod, receivedFrom:usesCredit?undefined:receivedFrom.trim(), externalReceipt:usesCredit?undefined:externalReceipt.trim() || undefined, items };
    const signature = JSON.stringify(payload);
    if (paymentRequest.current?.signature !== signature) {
      paymentRequest.current = { signature, key: crypto.randomUUID() };
    }
    const requestKey = paymentRequest.current.key;
    const recordPayment = (confirmedRepeatOf?: string) => api.post<{ receiptNumber: string; totalAmount: number }>(
      "/fees/payments/bulk", { ...payload, requestKey, confirmedRepeatOf },
    );
    paymentPending.current = true;
    setSaving(true);
    try {
      let result;
      try {
        result = await recordPayment();
      } catch (error) {
        if (!(error instanceof ApiResponseError) || error.status !== 409 || typeof error.body.matchingReceipt !== "string") throw error;
        const matchingReceipt = error.body.matchingReceipt;
        const confirmed = await confirm({
          title: "Record a separate payment?",
          message: `Receipt ${matchingReceipt} already records the same amount for these fees. Confirm only if you received a second payment.`,
          confirmLabel: "Record separate payment",
          variant: "warning",
        });
        if (!confirmed) {
          await reloadLedger();
          return;
        }
        result = await recordPayment(matchingReceipt);
      }
      setExternalReceipt(""); setPartial("");
      setReceipt({ ...result, studentName: ledger.student.name, paymentDate:payload.paymentDate,usedCredit:usesCredit });
      setReceivedFrom(""); setPaymentMethod("CASH");
      // Keep partially settled selections after using refund credit so the accountant
      // can collect the remaining cash balance without reselecting the fees.
      if(!usesCredit){setPayMonths([]); setPayFixed([]);}
      paymentRequest.current = null;
      await Promise.allSettled([
        reloadLedger(),
        reloadOverview(),
        mutate(key => typeof key === "string" && (key.startsWith("/accounting/") || key.startsWith("/accountant-reports/"))),
      ]);
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : "Unable to save changes.");
      await Promise.allSettled([reloadLedger(), reloadOverview()]);
    } finally {
      paymentPending.current = false;
      setSaving(false);
    }
  };

  const totalCollected = sumFeeAmounts(overview, student => student.totalPaid);
  const totalPending = sumFeeAmounts(overview, student => Math.max(0, student.balance));

  return (
    <div>
      {canIssueNotices && !receipt && (!!selectedSection || !!openStudentId) && <div className="card mb-3 flex flex-wrap items-center gap-4 p-3">
        <BSDatePicker label="Payment deadline (BS, optional)" value={dueDate} onChange={setDueDate} />
        <p className="text-xs text-slate-600">Used only when you print or send a notice.</p>
      </div>}
      {/* Receipt notification */}
      {receipt && (
        <div className="card p-4 mb-4">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50 p-3">
            <div className="flex items-center gap-3">
              <Receipt size={20} className="text-emerald-600" />
              <div>
                <p className="font-semibold text-emerald-800">{receipt.usedCredit?"Credit Applied":"Payment Recorded"} — {receipt.receiptNumber}</p>
                <p className="text-xs text-emerald-600">{receipt.studentName} • Rs {formatFeeAmount(receipt.totalAmount)} • {receipt.paymentDate}</p>
              </div>
            </div>
            <div className="flex gap-2">
              {printableReceipt?.printAllowed === false && <span className="text-xs">{printableReceipt.externalReceipt ? "External receipt · " + printableReceipt.externalReceipt : "Internal record only"}</span>}
              {printError && <button type="button" onClick={() => void retryReceipt()} className="btn-outline text-xs">Retry loading print copy</button>}
              <button onClick={() => setReceipt(null)} className="btn-ghost text-xs" aria-label="Close receipt preview"><X size={14} /></button>
            </div>
          </div>
          {!printableReceipt && !printError && <p role="status" className="mt-3 text-sm text-slate-600">Loading receipt preview…</p>}
          {printableReceipt && !printError && printableReceipt.printAllowed !== false && <ReceiptDocument receipt={printableReceipt}
            actions={canSendNotices ? <><FeeEmailDialog key={receipt.receiptNumber} target={{kind:"RECEIPT",receiptNumber:receipt.receiptNumber}}/><FeeWhatsAppDialog key={"wa-"+receipt.receiptNumber} target={{kind:"RECEIPT",receiptNumber:receipt.receiptNumber}}/></> : undefined} />}
        </div>
      )}

      {openStudentId && !ledger && (loadingLedger || ledgerError) && (
        <div className="card mb-4 p-4 text-sm">
          <button className="underline" onClick={handleCloseLedger}>Back to class list</button>
          {ledgerError ? <><p role="alert">Could not load this student’s fee ledger.</p><button type="button" className="mt-2 underline" onClick={() => void reloadLedger()}>Retry</button></> : <p role="status">Loading fee ledger…</p>}
        </div>
      )}

      {/* Student Ledger View */}
      {ledger && !receipt && (
        <div>
          <div className="flex items-center justify-between mb-4">
            <button onClick={handleCloseLedger} className="flex items-center gap-1 text-sm text-primary hover:underline"><ArrowLeft size={16} /> Back to class list</button>
            <div className="flex flex-wrap gap-2">
              <select aria-label="Notice month" className="rounded border px-2 text-sm" value={currentMonth} onChange={e => setCurrentMonth(e.target.value)}>
                {BS_MONTH_NAMES.map((month, i) => <option disabled={i < BS_MONTH_NAMES.indexOf(ledger.feeStartMonth)} key={month}>{month}</option>)}
              </select>
              <button disabled={printing || BS_MONTH_NAMES.indexOf(currentMonth) < BS_MONTH_NAMES.indexOf(ledger.feeStartMonth)} onClick={() => void printNotices("single")} className="btn-outline text-xs"><FileText size={14} /> {canIssueNotices ? "Print fee notice" : "Preview fee statement"}</button>{canSendNotices && <button disabled={sending} onClick={()=>void sendNotices(true)} className="btn-primary text-xs"><Send size={14}/> Send to parents</button>}{canSendNotices && <FeeEmailDialog key={ledger.student.id+currentMonth+dueDate} target={{kind:"NOTICE",studentId:ledger.student.id,academicYearId:activeYear.id,month:currentMonth,dueDate:dueDate||undefined}} label="Email notice"/>}{canSendNotices&&<FeeWhatsAppDialog key={"wa-"+ledger.student.id+currentMonth+dueDate} target={{kind:"NOTICE",studentId:ledger.student.id,academicYearId:activeYear.id,month:currentMonth,dueDate:dueDate||undefined}}/>}</div>
          </div>

          <div className="card p-4 mb-4">
            <div className="flex items-center justify-between">
              <div><h2 className="font-display font-bold text-primary text-lg">{ledger.student.name}</h2><p className="text-sm text-gray-500">{ledger.student.className} — Section {ledger.student.section} {ledger.student.rollNo ? `• Roll ${ledger.student.rollNo}` : ""}</p></div>
              {!readOnly && <div className="text-right"><p className="text-xs text-gray-500">Payment Total</p><p className="text-lg font-bold text-primary">Rs {formatFeeAmount(paymentTotal)}</p></div>}
            </div>
            <div className="mt-3 border-t pt-3 text-sm text-slate-600">
              Fees start in <strong>{ledger.feeStartMonth}</strong>
              {!readOnly && <details key={ledger.student.id + ledger.feeStartMonth} className="mt-1">
                <summary className="cursor-pointer text-xs text-primary">Correct start month</summary>
                <form className="mt-3 flex flex-wrap gap-2" onSubmit={async event => {
                  event.preventDefault();
                  const data = new FormData(event.currentTarget);
                  if (saving || data.get("month") === ledger.feeStartMonth) return;
                  setSaving(true);
                  try {
                    await api.put(`/fees/student-ledger/${ledger.student.id}/fee-start`, {
                      academicYearId: activeYear.id, previousMonth: ledger.feeStartMonth,
                      feeStartMonth: data.get("month"), reason: data.get("reason"),
                    });
                    setPayMonths([]); setPayFixed([]); setPartial("");
                    await mutate(key => typeof key === "string" && (key.startsWith("/fees/") || key.startsWith("/accountant/")));
                    toast.success("Fee start updated");
                  } catch (err) { toast.error(err instanceof Error ? err.message : "Could not update fee start"); }
                  finally { setSaving(false); }
                }}>
                  <select name="month" aria-label="Corrected start month" defaultValue={ledger.feeStartMonth} className="rounded border px-2">
                    {BS_MONTH_NAMES.map(month => <option key={month}>{month}</option>)}
                  </select>
                  <input className="input flex-1" name="reason" required maxLength={500} placeholder="Reason for correction" aria-label="Reason for correction"/>
                  <button disabled={saving} className="btn-primary text-xs">Save correction</button>
                  <p className="w-full text-xs">This changes dues for this school year. Past sent notices remain unchanged.</p>
                </form>
              </details>}
            </div>
          </div>

          {ledger.studentCredit && <StudentCreditCard key={`credit:${ledger.student.id}:${activeYear.id}`} credit={ledger.studentCredit} studentId={ledger.student.id} academicYearId={activeYear.id} canRefund={canUseCredit&&!readOnly} disabled={saving} onChange={async()=>{await Promise.allSettled([reloadLedger(),reloadOverview(),mutate(key=>typeof key==="string"&&(key.startsWith("/accounting/")||key.startsWith("/accountant-reports/")))]);}}/>}
          {canIssueStock && !readOnly && <StudentStockPanel key={`stock:${ledger.student.id}:${activeYear.id}`} studentId={ledger.student.id}
            academicYearId={activeYear.id} studentName={ledger.student.name} disabled={saving} onChange={async () => {
              setPayMonths([]); setPayFixed([]); setPartial("");
              await Promise.allSettled([reloadLedger(), reloadOverview()]);
            }} />}

          {Boolean(ledger.unappliedScholarships?.length) && (
            <p className="mb-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
              Unapplied scholarship for {ledger.unappliedScholarships?.map(({ name }) => name).join(", ")}. That fee category is not billed to this student.
            </p>
          )}

          <div className={`grid items-start gap-4 ${readOnly ? "" : "lg:grid-cols-[minmax(0,1fr)_19rem]"}`}>
            <div className="min-w-0 space-y-4">
              <section className="card overflow-hidden">
                <div className="border-b bg-gray-50 px-4 py-3">
                  <h3 className="text-sm font-semibold text-primary">Monthly Fees</h3>
                  {!readOnly && <p className="mt-1 text-xs text-slate-600">Select unpaid months, including future months in this academic year.</p>}
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4">
                  {ledger.monthGrid.map((entry) => {
                    if (entry.status === "NOT_APPLICABLE") return (
                      <button key={entry.month} type="button" disabled className="border-b border-r border-slate-200 bg-slate-50 p-4 text-left text-slate-500">
                        <span className="block text-sm font-semibold">{entry.month}</span>
                        <span className="text-xs">Not applicable</span>
                      </button>
                    );
                    const isSelected = payMonths.includes(entry.month);
                    const remaining = sumFeeAmounts(entry.categories, ({ amount, paid }) => remainingFee(amount, paid));
                    const isFuture = entry.monthIndex > calendarMonthIndex;
                    const label = !remaining ? (entry.totalDue > 0 ? "Paid" : "No fee") : isFuture ? "Advance payment" : entry.monthIndex === calendarMonthIndex ? "Due this month" : "Overdue";
                    const statusColor = !remaining ? "text-emerald-700" : isFuture ? "text-blue-700" : entry.monthIndex === calendarMonthIndex ? "text-amber-800" : "text-red-700";
                    return (
                      <button key={entry.month} type="button" disabled={readOnly || !remaining || saving} aria-pressed={isSelected}
                        onClick={() => togglePayMonth(entry.month)}
                        className={`relative space-y-1 border-b border-r border-slate-100 p-3 text-left focus-visible:z-10 focus-visible:outline-2 focus-visible:outline-primary disabled:cursor-default ${isSelected ? "bg-blue-50 ring-2 ring-inset ring-primary" : remaining ? "bg-white hover:bg-slate-50" : "bg-slate-50"}`}>
                        <span className="flex items-center justify-between gap-1 text-sm font-semibold text-primary">{entry.month}{isSelected && <Check size={14} aria-hidden />}</span>
                        <span className={`block text-xs font-medium ${statusColor}`}>{label}</span>
                        {remaining > 0 && <span className="block text-sm font-bold text-slate-900">Rs {formatFeeAmount(remaining)}</span>}
                        {entry.categories.map((category, index) => (
                          <span key={`${category.categoryId}-${index}`} className="block text-xs text-slate-600">
                            {category.categoryName} · Rs {formatFeeAmount(category.amount)}
                            <ScholarshipReduction fee={category} />
                          </span>
                        ))}
                      </button>
                    );
                  })}
                </div>
              </section>

              {visibleFixedFees.length > 0 && (
                <section className="card overflow-hidden">
                  <h3 className="border-b bg-gray-50 px-4 py-3 text-sm font-semibold text-primary">Annual / One-time Fees{visibleFixedFees.some(fee => fee.frequency === "STOCK") ? " & stock items" : ""}</h3>
                  <ul className="divide-y divide-slate-100">
                    {visibleFixedFees.map((fee) => {
                      const remaining = remainingFee(fee.amount, fee.paid);
                      const isSelected = payFixed.some(({ categoryId }) => categoryId === fee.categoryId);
                      const dueIndex = ledger.monthGrid.findIndex(({ month }) => month === fee.dueMonth);
                      const currentIndex = ledger.monthGrid.findIndex(({ month }) => month === currentMonth);
                      const carriedForward = remaining > 0 && dueIndex >= 0 && dueIndex < currentIndex;
                      return (
                        <li key={fee.categoryId} className="flex items-stretch">
                          <button type="button" disabled={readOnly || remaining <= 0 || saving} aria-pressed={isSelected}
                            onClick={() => togglePayFixed(fee.categoryId, remaining)}
                            className={`flex min-w-0 flex-1 justify-between gap-2 px-4 py-2.5 text-left text-sm ${isSelected ? "bg-blue-50 ring-2 ring-inset ring-primary" : "enabled:hover:bg-slate-50"}`}>
                            <span className="font-medium">{fee.categoryName}{fee.dueMonth && (
                              <span className="block text-xs text-slate-600">{carriedForward ? "Carried forward from" : "Due in"} {fee.dueMonth}</span>
                            )}<ScholarshipReduction fee={fee} /></span>
                            <span className={remaining > 0 ? "font-semibold text-primary" : "font-semibold text-emerald-700"}>{remaining > 0 ? `Rs ${formatFeeAmount(remaining)}` : "Paid"}</span>
                          </button>
                          {canIssueStock&&!readOnly&&fee.frequency==="STOCK"&&fee.paid===0&&remaining>0&&<CancelStockIssueButton key={`${ledger.student.id}:${activeYear.id}:${fee.categoryId}`} studentId={ledger.student.id} academicYearId={activeYear.id} categoryId={fee.categoryId} label={fee.categoryName} disabled={saving} onChange={async()=>{
                            setPayMonths([]);setPayFixed([]);setPartial("");
                            await Promise.allSettled([reloadLedger(),reloadOverview(),mutate(key=>typeof key==="string"&&(key.startsWith("/inventory/")||key.startsWith("/accounting/")||key.startsWith("/accountant-reports/")))]);
                          }}/>}
                        </li>
                      );
                    })}
                  </ul>
                </section>
              )}
            </div>

            {!readOnly && <aside className="card p-4 lg:sticky lg:top-4">
              <h3 className="text-sm font-semibold text-primary">Payment Summary</h3>
              {selectedItems.length === 0 ? (
                <p className="mt-2 text-sm text-slate-600">Select months or fees to collect.</p>
              ) : (
                <>
                  <ul className="my-3 divide-y divide-slate-100 border-y border-slate-100 text-sm">
                    {selectedMonths.map(({ month, inAdvance, items }) => (
                      <li key={month} className="flex justify-between gap-2 py-2">
                        <span>{month}{inAdvance && <span className="block text-xs font-medium text-blue-700">Advance payment</span>}</span>
                        <strong>Rs {formatFeeAmount(sumFeeAmounts(items, item => item.amount))}</strong>
                      </li>
                    ))}
                    {selectedFixed.map(({ feeCategoryId, label, amount }) => (
                      <li key={feeCategoryId} className="flex justify-between gap-2 py-2">
                        <span>{label}</span><strong>Rs {formatFeeAmount(amount)}</strong>
                      </li>
                    ))}
                  </ul>
                  <div className="grid gap-3">
                    <label className="label">{usesCredit?"Credit to apply (Rs)":"Amount received (Rs)"}
                      <input className="input mt-1 w-full" inputMode="decimal" value={partial} placeholder={maximum.toFixed(2)} onChange={e => setPartial(e.target.value)} />
                    </label>
                    <p className="text-xs text-slate-600">{usesCredit?`Available refund credit: Rs ${formatFeeAmount(creditBalance)}. No new cash received; remaining fees can be paid separately.`:"Leave blank to collect the full selection. Partial payments cover the selected months in calendar order, then other fees."}</p>
                    {invalidAmount && <p role="alert" className="text-sm text-red-700">Enter a positive amount up to Rs {formatFeeAmount(maximum)}.</p>}
                    {!usesCredit&&<label className="label">External receipt no. (optional)
                      <input className="input mt-1 w-full" maxLength={100} value={externalReceipt} onChange={e => setExternalReceipt(e.target.value)} />
                    </label>}
                    <div><p className="label">Payment date</p>{usesCredit?<p className="text-sm">{getTodayBS()}</p>:<BSDatePicker value={paymentDate} onChange={setPaymentDate} />}</div>
                    <label className="label">Payment method
                      <select className="input mt-1 w-full" value={paymentMethod} onChange={(event) => {setPaymentMethod(event.target.value);setPartial("");}}>
                        <option value="CASH">Cash</option><option value="BANK">Bank</option><option value="ONLINE">Online</option>{canUseCredit&&(creditBalance>0||usesCredit)&&<option value="STUDENT_CREDIT">Use student refund credit</option>}
                      </select>
                    </label>
                    {!usesCredit&&<label className="label">Received from <span className="font-normal text-slate-500">(optional)</span>
                      <input className="input mt-1 w-full" value={receivedFrom}
                        maxLength={120} placeholder="Parent or guardian name" disabled={saving}
                        onChange={event => setReceivedFrom(event.target.value)} />
                    </label>}
                    <div className="hidden items-center justify-between gap-2 border-t border-slate-100 pt-3 lg:flex">
                      <span className="text-sm text-slate-600">Total</span><strong className="text-xl text-primary">Rs {formatFeeAmount(paymentTotal)}</strong>
                    </div>
                    <button type="button" onClick={handleCollect} disabled={saving || !paymentDate || invalidAmount} className="btn-primary hidden justify-center text-sm lg:flex">
                      <Receipt size={16} />{saving ? "Processing..." : usesCredit ? "Apply credit" : "Record Payment"}
                    </button>
                  </div>
                </>
              )}
            </aside>}
          </div>

          {!readOnly && items.length > 0 && (
            <div className="sticky bottom-0 z-10 mt-3 flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white p-3 shadow-sm lg:hidden">
              <div><p className="text-xs text-slate-600">Payment Total</p><strong className="text-lg text-primary">Rs {formatFeeAmount(paymentTotal)}</strong></div>
              <button type="button" onClick={handleCollect} disabled={saving || !paymentDate || invalidAmount} className="btn-primary text-sm">
                <Receipt size={16} />{saving ? "Processing..." : usesCredit ? "Apply credit" : "Record Payment"}
              </button>
            </div>
          )}

          {/* Recent Payments */}
          {ledger.recentPayments.length > 0 && (
            <div className="card overflow-hidden">
              <div className="px-4 py-2 bg-gray-50 border-b"><h3 className="text-sm font-semibold text-primary">Recent Payments</h3></div>
              <div className="overflow-x-auto"><table className="w-full text-xs"><thead><tr className="table-header"><th className="text-left px-4 py-2">Date</th><th className="text-left px-4 py-2">Category</th><th className="text-left px-4 py-2">Month</th><th className="text-right px-4 py-2">Amount</th><th className="text-left px-4 py-2">Receipt</th></tr></thead>
              <tbody>{ledger.recentPayments.map((p, i: number) => (<tr key={i} className="border-t border-gray-100"><td className="px-4 py-2">{p.paymentDate}</td><td className="px-4 py-2">{p.category}</td><td className="px-4 py-2 text-gray-500">{p.paidMonth || "—"}</td><td className="px-4 py-2 text-right">Rs {formatFeeAmount(p.amount)}</td><td className="px-4 py-2 text-gray-400">{p.receiptNumber}{p.noticeReference && <div>{p.noticeReference}</div>}{p.externalReceipt && <div>External receipt {p.externalReceipt}</div>}</td></tr>))}</tbody></table></div>
            </div>
          )}
        </div>
      )}

      {/* Section Overview */}
      {!ledger && !receipt && !openStudentId && (
        <div>
          <div className="grid gap-3 mb-4 sm:grid-cols-3">
            <div className="min-w-0"><label className="label">Grade</label><select className="input" value={selectedGrade} onChange={(e) => handleGradeChange(e.target.value)}><option value="">Select</option>{grades.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</select></div>
            <div className="flex-1"><label className="label">Section</label><select className="input" value={selectedSection} onChange={(e) => handleSectionChange(e.target.value)}><option value="">Select</option>{sections.map((s) => <option key={s.id} value={s.id}>Section {s.name}</option>)}</select></div>
            <div className="flex-1"><label className="label">Notice Month</label><select className="input" value={currentMonth} onChange={(e) => handleMonthChange(e.target.value)}>{BS_MONTH_NAMES.map((m) => <option key={m} value={m}>{m}</option>)}</select></div>
          </div>

          {!overviewError && !loadingOverview && overview.length > 0 && (
            <div className="grid gap-3 mb-4 sm:grid-cols-2 xl:grid-cols-3">
              <div className="card p-3 text-center"><p className="text-xs text-gray-500">Collected</p><p className="text-lg font-bold text-emerald-600">Rs {formatFeeAmount(totalCollected)}</p></div>
              <div className="card p-3 flex-1 text-center"><p className="text-xs text-gray-500">Pending (up to {currentMonth})</p><p className="text-lg font-bold text-red-600">Rs {formatFeeAmount(totalPending)}</p></div>
              <div className="card p-3 flex flex-wrap items-center gap-2">
                <button disabled={printing} onClick={() => void printNotices("compact")} className="btn-outline text-xs whitespace-nowrap"><Printer size={14} /> {canIssueNotices ? "Print 4 per A4" : "Preview 4 per A4"}</button>
                <button disabled={printing} onClick={() => void printNotices("individual")} className="btn-ghost text-xs whitespace-nowrap"><Printer size={14} /> {canIssueNotices ? "Print individually" : "Preview individual"}</button>{canSendNotices&&<button disabled={sending} onClick={()=>void sendNotices(false)} className="btn-primary text-xs"><Send size={14}/> Send to class parents</button>}
              </div>
            </div>
          )}

          {overviewError ? <div className="card"><DataState kind="error" title="Could not load fee records" detail="No balance can be confirmed until records load." retry={() => void reloadOverview()}/></div> : loadingOverview && <div className="card"><DataState kind="loading" title="Loading fee records…"/></div>}

          {!overviewError && !loadingOverview && overview.length > 0 && (
            <div className="card overflow-hidden">
              <div className="overflow-x-auto"><table className="w-full text-sm">
                <thead><tr className="table-header"><th className="text-left px-4 py-2">Roll</th><th className="text-left px-4 py-2">Student</th><th className="text-left px-4 py-2">Paid Up To</th><th className="text-right px-4 py-2">Due</th><th className="text-right px-4 py-2">Paid</th><th className="text-right px-4 py-2">Balance</th><th className="w-12"></th></tr></thead>
                <tbody>{overview.map((s) => (
                  <tr key={s.id} onClick={() => handleOpenLedger(s.id)} className="border-t border-gray-100 hover:bg-surface cursor-pointer transition-colors">
                    <td className="px-4 py-2 text-gray-400">{s.rollNo || "—"}</td>
                    <td className="px-4 py-2 font-medium text-primary">{s.name}</td>
                    <td className="px-4 py-2"><span className={`text-xs px-2 py-0.5 rounded-full ${s.paidUpTo !== "—" ? "bg-emerald-50 text-emerald-700" : "bg-red-50 text-red-600"}`}>{s.paidUpTo}</span></td>
                    <td className="px-4 py-2 text-right text-gray-500">Rs {formatFeeAmount(s.totalDueUpToNow)}</td>
                    <td className="px-4 py-2 text-right text-emerald-600">Rs {formatFeeAmount(s.paidAgainstDue ?? s.totalPaid)}</td>
                    <td className="px-4 py-2 text-right font-semibold text-red-600">{s.beforeFeeStart ? <span className="text-slate-500">Not applicable</span> : s.balance > 0 ? `Rs ${formatFeeAmount(s.balance)}` : <span className="text-emerald-600">Clear</span>}</td>
                    <td className="px-4 py-2"><ChevronRight size={14} className="text-gray-300" /></td>
                  </tr>))}</tbody>
              </table></div>
            </div>
          )}
          {selectedSection && !overviewError && !loadingOverview && overviewData && overview.length === 0 && <div className="card"><DataState kind="empty" title="No fee records for this section" detail="Check students and fee structure for the selected month."/></div>}
          {!selectedSection && <div className="card"><DataState kind="empty" title="Choose a class" detail="Select grade, section, and notice month to view fee records."/></div>}
        </div>
      )}
    </div>
  );
}
