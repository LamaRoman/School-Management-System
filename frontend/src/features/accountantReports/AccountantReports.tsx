"use client";

import { Suspense, useState } from "react";
import { useSearchParams } from "next/navigation";
import { type LucideIcon, AlertTriangle, BookOpen, FileBarChart, Users, Calendar, Receipt } from "lucide-react";
import { useActiveYear } from "@/hooks/useReferenceData";
import { DailyCashBook } from "./DailyCashBook";
import { PaymentHistory } from "./PaymentHistory";
import { DefaulterReport } from "./DefaulterReport";
import { DiscountReport } from "./DiscountReport";
import { MonthlySummary } from "./MonthlySummary";
import { StudentCount } from "./StudentCount";

type ReportView = "menu" | "daily-cashbook" | "payment-history" | "defaulters" | "discounts" | "monthly-summary" | "student-count";

export default function AccountantReportsPage() {
  return <Suspense fallback={null}><ReportRoute /></Suspense>;
}

function ReportRoute() {
  const report = useSearchParams().get("report");
  const initialView = report === "daily-cashbook" || report === "defaulters" || report === "monthly-summary" || report === "payment-history" ? report : "menu";
  return <Reports key={initialView} initialView={initialView} />;
}

function Reports({ initialView }: { initialView: ReportView }) {
  const [view, setView] = useState<ReportView>(initialView);
  const { activeYear } = useActiveYear();

  if (!activeYear) return <div className="max-w-5xl mx-auto p-4 sm:p-6"><div className="card p-8 text-center text-gray-400">Loading...</div></div>;

  return (
    <div className="max-w-5xl mx-auto p-4 sm:p-6">
      {view === "menu" && <ReportMenu onSelect={setView} />}
      {view === "daily-cashbook" && <DailyCashBook onBack={() => setView("menu")} />}
      {view === "payment-history" && <PaymentHistory activeYear={activeYear} onBack={() => setView("menu")} />}
      {view === "defaulters" && <DefaulterReport activeYear={activeYear} onBack={() => setView("menu")} />}
      {view === "discounts" && <DiscountReport activeYear={activeYear} onBack={() => setView("menu")} />}
      {view === "monthly-summary" && <MonthlySummary activeYear={activeYear} onBack={() => setView("menu")} />}
      {view === "student-count" && <StudentCount activeYear={activeYear} onBack={() => setView("menu")} />}
    </div>
  );
}

function ReportMenu({ onSelect }: { onSelect: (v: ReportView) => void }) {
  const reports: { key: ReportView; title: string; description: string; icon: LucideIcon }[] = [
    { key: "daily-cashbook", title: "Daily Cash Book", description: "Today's collections summary for principal's signature", icon: Calendar },
    { key: "payment-history", title: "Payment History", description: "Search by receipt number, student, or date range", icon: Receipt },
    { key: "defaulters", title: "Fee Defaulter Report", description: "Students with overdue fees by grade/section", icon: AlertTriangle },
    { key: "discounts", title: "Fee Discount Report", description: "All scholarships and discounts applied", icon: BookOpen },
    { key: "monthly-summary", title: "Monthly Summary", description: "Total collected vs expected, by fee category", icon: FileBarChart },
    { key: "student-count", title: "Student Count", description: "Grade-wise enrollment for government reporting", icon: Users },
  ];

  return (
    <div>
      <h1 className="text-2xl font-display font-bold text-primary mb-6">Fee Reports</h1>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {reports.map((r) => (
          <div key={r.key} onClick={() => onSelect(r.key)} className="card p-5 hover:shadow-md cursor-pointer transition-all">
            <div className="flex items-start gap-4">
              <div className="p-2 bg-primary/10 rounded-lg"><r.icon size={22} className="text-primary" /></div>
              <div><h3 className="font-semibold text-primary">{r.title}</h3><p className="text-sm text-gray-500 mt-1">{r.description}</p></div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
