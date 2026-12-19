"use client";

import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { FeeManagement } from "@/features/fees/FeeManagement";

function AccountantFees() {
  const studentId = useSearchParams().get("student");
  return <FeeManagement key={studentId ?? "fees"} initialStudentId={studentId} />;
}

export default function AccountantFeesPage() {
  return <Suspense fallback={<p className="p-6 text-sm text-slate-600">Loading fee collection…</p>}><AccountantFees /></Suspense>;
}
