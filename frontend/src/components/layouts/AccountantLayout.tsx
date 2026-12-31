"use client";
import WorkspaceShell from "./WorkspaceShell";
import ChangePasswordModal from "@/components/ui/ChangePasswordModal";
import { useEffect, useState } from "react";
import { useRouter, usePathname } from "next/navigation";
import { useAuth } from "@/hooks/useAuth";
import { useSchoolSubscription } from "@/hooks/useSchoolSubscription";
import { canRead, canWrite, featureForPath } from "@/features/subscriptions/subscriptionTypes";
import { SchoolSubscriptionBanner, SubscriptionFeatureGate, SubscriptionLoadState } from "@/features/subscriptions/SchoolSubscriptionBanner";
import { usePendingPaymentProofs } from "@/features/parentPortal/usePendingPaymentProofs";
import StaffActivationPrompt from "@/features/auth/StaffActivationPrompt";
import {
  UserPlus,
  Receipt,
  Banknote,
  BookOpen,
  Search,
  Megaphone,
  LayoutDashboard,
  FileBarChart,
  FileSpreadsheet,
} from "lucide-react";

const tabs = [
  { href: "/accountant", label: "Dashboard", icon: LayoutDashboard },
  { href: "/accountant/fees", label: "Fee Collection", icon: Banknote },
  { href: "/accountant/reports", label: "Fee Reports", icon: FileBarChart },
  { href: "/accountant/parents", label: "Parent Portal", icon: UserPlus },
  { href: "/accountant/receipts", label: "Receipts", icon: Receipt },
  { href: "/accountant/students", label: "Students", icon: Search },
  { href: "/accountant/admissions", label: "Admissions", icon: UserPlus },
  { href: "/accountant/accounting", label: "Accounting", icon: BookOpen },
  { href: "/accountant/notices", label: "Notices", icon: Megaphone },
  { href: "/accountant/excel-backup", label: "Excel Backup", icon: FileSpreadsheet },
];

const allowedRoles = ["ACCOUNTANT", "ADMIN"];

export default function AccountantLayout({ children }: { children: React.ReactNode }) {
  const [showChangePassword, setShowChangePassword] = useState(false);
  const { user, loading, logout } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const { data: subscription, error: subscriptionError, mutate: reloadSubscription } = useSchoolSubscription(!!user && allowedRoles.includes(user.role));
  const pendingProofs=usePendingPaymentProofs(user?.role==="ACCOUNTANT"&&user.emailVerified===true&&canRead(subscription,"PARENT_PORTAL"));
  const roleAccess = user?.role === "ADMIN" || canRead(subscription, "ACCOUNTANT");
  const visibleTabs = roleAccess ? tabs.filter(tab => (user?.role === "ACCOUNTANT" || !["/accountant/parents", "/accountant/excel-backup"].includes(tab.href)) && canRead(subscription, featureForPath(tab.href))) : [];

  useEffect(() => {
    if (!loading && !user) router.replace("/login");
    if (!loading && user && !allowedRoles.includes(user.role)) router.replace("/");
  }, [user, loading, router]);

  const authorized = !loading && !!user && allowedRoles.includes(user.role);
  if (user?.role === "ACCOUNTANT" && user.emailVerified !== true) return <StaffActivationPrompt />;
  // Admissions and fee collection live here (one home per task, W3), and the admin portal
  // links in for them — so an admin needs a way back to their own portal.
  const isAdmin = user?.role === "ADMIN";

  return (
    <>
      <WorkspaceShell roleLabel="Accountant Panel" navItems={visibleTabs.map(tab => isAdmin && tab.href === "/accountant/fees" ? { ...tab, label: subscription?.plan === "BASIC" ? "Fee Collection" : "Fee Overview" } : tab.href==="/accountant/parents" ? {...tab,badge:pendingProofs.data?.pendingCount} : tab)} userLabel={user?.email} onChangePassword={() => setShowChangePassword(true)} onLogout={logout} returnHref={isAdmin ? "/admin" : undefined}>
        {authorized ? subscription ? <>
          {!isAdmin && <div className="px-4 pt-3 sm:px-6 print:hidden empty:hidden"><SchoolSubscriptionBanner subscription={subscription}/></div>}
          {!roleAccess ? <SubscriptionFeatureGate subscription={subscription} feature="ACCOUNTANT">{null}</SubscriptionFeatureGate> : <>
            {user?.role === "ACCOUNTANT" && !canWrite(subscription, "ACCOUNTANT") && !subscription.readOnly && <p className="mx-4 mb-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900 print:hidden">This workspace is read-only. Contact your school administrator.</p>}
            <SubscriptionFeatureGate subscription={subscription} feature={featureForPath(pathname)}>{children}</SubscriptionFeatureGate>
          </>}
        </> : <SubscriptionLoadState error={subscriptionError} retry={() => void reloadSubscription()}/> : (
          <div className="flex items-center justify-center py-24"><div className="animate-pulse text-primary font-display text-xl">Loading...</div></div>
        )}
      </WorkspaceShell>
      {showChangePassword && <ChangePasswordModal onClose={() => setShowChangePassword(false)} />}
    </>
  );
}
