"use client";
import WorkspaceShell from "./WorkspaceShell";
import ChangePasswordModal from "@/components/ui/ChangePasswordModal";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/hooks/useAuth";
import {
  School,
  CalendarDays,
  CreditCard,
} from "lucide-react";

const navItems = [
  { href: "/super-admin/schools", label: "Schools", icon: School },
  { href: "/super-admin/subscriptions", label: "Subscription plans", icon: CreditCard },
  { href: "/super-admin/parent-portal", label: "Parent portal settings", icon: School },
  { href: "/super-admin/calendar", label: "Shared Holidays", icon: CalendarDays },
];

export default function SuperAdminLayout({ children }: { children: React.ReactNode }) {
  const [showChangePassword, setShowChangePassword] = useState(false);
  const { user, loading, logout } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (!loading && !user) router.replace("/login");
    if (!loading && user && user.role !== "SUPER_ADMIN") router.replace("/");
  }, [user, loading, router]);

  const authorized = !loading && !!user && user.role === "SUPER_ADMIN";

  return (
    <>
      <WorkspaceShell roleLabel="Super Admin" navItems={navItems} userLabel={user?.email} onChangePassword={() => setShowChangePassword(true)} onLogout={logout} padded>
        {authorized ? children : (
          <div className="flex items-center justify-center py-24"><div className="animate-pulse text-primary font-display text-xl">Loading...</div></div>
        )}
      </WorkspaceShell>
      {showChangePassword && <ChangePasswordModal onClose={() => setShowChangePassword(false)} />}
    </>
  );
}
