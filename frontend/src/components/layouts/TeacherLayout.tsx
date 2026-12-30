"use client";
import WorkspaceShell from "./WorkspaceShell";
import ChangePasswordModal from "@/components/ui/ChangePasswordModal";
import { useEffect, useState } from "react";
import { useRouter, usePathname } from "next/navigation";
import { useAuth } from "@/hooks/useAuth";
import { useSchoolSubscription } from "@/hooks/useSchoolSubscription";
import { canRead, featureForPath } from "@/features/subscriptions/subscriptionTypes";
import { SchoolSubscriptionBanner, SubscriptionFeatureGate, SubscriptionLoadState } from "@/features/subscriptions/SchoolSubscriptionBanner";
import { useMyAssignments } from "@/hooks/useReferenceData";
import StaffActivationPrompt from "@/features/auth/StaffActivationPrompt";
import { ClipboardList, CalendarCheck,
  ClipboardCheck, Users, CalendarDays, BookOpen, Megaphone, LayoutDashboard, FileText } from "lucide-react";

const allowedRoles = ["TEACHER", "ADMIN"];

export default function TeacherLayout({ children }: { children: React.ReactNode }) {
  const [showChangePassword, setShowChangePassword] = useState(false);
  const { user, loading, logout } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const needsActivation = user?.role === "TEACHER" && user.emailVerified !== true;
  const { data: subscription, error: subscriptionError, mutate: reloadSubscription } = useSchoolSubscription(!!user && allowedRoles.includes(user.role) && !needsActivation);
  const { classTeacherSections } = useMyAssignments(!loading && !!user && allowedRoles.includes(user.role) && !needsActivation);
  const isClassTeacher = classTeacherSections.length > 0;

  useEffect(() => {
    if (!loading && !user) router.replace("/login");
    if (!loading && user && !allowedRoles.includes(user.role)) router.replace("/");
  }, [user, loading, router]);

  const authorized = !loading && !!user && allowedRoles.includes(user.role);
  if (needsActivation) return <StaffActivationPrompt />;

  const tabs = [
    // ── All teachers ──
    { href: "/teacher/dashboard", label: "Dashboard", icon: LayoutDashboard },
    { href: "/teacher/marks", label: "Marks Entry", icon: ClipboardList },
    { href: "/teacher/homework", label: "Homework", icon: BookOpen },
    { href: "/teacher/exam-routine", label: "Exam Routine", icon: CalendarDays },
    { href: "/teacher/notices", label: "Notices", icon: Megaphone },
    // ── Class teachers only ──
    // Report Cards are nested under Results; Grade Sheet and Observations are
    // reachable from the class card. Attendance stays — it's a daily action, and
    // detouring through Dashboard every time would add friction to the
    // most frequent thing a class teacher does.
    ...(isClassTeacher
      ? [
          { href: "/teacher/students", label: "My Students", icon: Users },
          { href: "/teacher/attendance", label: "Attendance", icon: CalendarCheck },
          // Results gets a permanent tab despite being termly: it is the
          // hand-off that decides whether families see anything at all, and
          // the running "6 of 8 subjects entered" indicator is meant to be
          // glanceable *during* entry, not found only at the end.
          { href: "/teacher/results", label: "Results", icon: ClipboardCheck, children: canRead(subscription, featureForPath("/teacher/my-class")) ? [{ href: "/teacher/my-class", label: "Report Cards", icon: FileText }] : [] },
        ]
      : []),
  ].filter(tab => canRead(subscription, featureForPath(tab.href)));

  const printSensitive = ["/teacher/grade-sheet"].some(path => pathname === path || pathname.startsWith(path + "/"));
  return (
    <>
      <WorkspaceShell roleLabel="Teacher Panel" navItems={tabs} userLabel={user?.teacher?.name || user?.email} onChangePassword={() => setShowChangePassword(true)} onLogout={logout} returnHref={user?.role === "ADMIN" ? "/admin" : undefined} useWorkspaceStyle={!printSensitive}>
        {authorized ? subscription ? <>
          {subscription.status !== "LEGACY" && <div className="px-4 pt-3 sm:px-6 print:hidden empty:hidden"><SchoolSubscriptionBanner subscription={subscription}/></div>}
          <SubscriptionFeatureGate subscription={subscription} feature={featureForPath(pathname)}>{children}</SubscriptionFeatureGate>
        </> : <SubscriptionLoadState error={subscriptionError} retry={() => void reloadSubscription()}/> : (
          <div className="flex items-center justify-center py-24"><div className="animate-pulse text-primary font-display text-xl">Loading...</div></div>
        )}
      </WorkspaceShell>
      {showChangePassword && <ChangePasswordModal onClose={() => setShowChangePassword(false)} />}
    </>
  );
}
