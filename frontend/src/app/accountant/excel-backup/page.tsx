"use client";
import AcademicYearBackup from "@/features/accountantReports/AcademicYearBackup";
import { useAuth } from "@/hooks/useAuth";
import { useSchoolSubscription } from "@/hooks/useSchoolSubscription";
import { canRead } from "@/features/subscriptions/subscriptionTypes";
export default function ExcelBackupPage() {
  const {user}=useAuth();const {data:subscription}=useSchoolSubscription();
  return <main className="mx-auto max-w-[88rem] space-y-5 px-4 py-5 sm:px-6 xl:px-8"><header><h1 className="font-sans text-3xl font-bold tracking-tight text-slate-900">Excel Backup</h1><p className="mt-1 text-sm text-slate-600">Create or update a confidential academic-year workbook on this computer.</p></header>{user?.role==="ACCOUNTANT"&&user.schoolId&&canRead(subscription,"ACCOUNTANT")?<AcademicYearBackup schoolId={user.schoolId}/>:<p className="card p-5 text-sm text-slate-600">This backup is available to authorized accountants only.</p>}</main>;
}
