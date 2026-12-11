"use client";
import ChangePasswordModal from "@/components/ui/ChangePasswordModal";
import { useEffect, useState } from "react";
import { useRouter, usePathname } from "next/navigation";
import Link from "next/link";
import { useAuth } from "@/hooks/useAuth";
import {
  LogOut,
  Landmark,
  UserPlus,
  Receipt,
  Banknote,
  BookOpen,
  Search,
  Megaphone,
  LayoutDashboard,
  FileBarChart,
  KeyRound,
  ArrowLeft,
} from "lucide-react";

const tabs = [
  { href: "/accountant", label: "Dashboard", icon: LayoutDashboard },
  { href: "/accountant/fees", label: "Fee Collection", icon: Banknote },
  { href: "/accountant/receipts", label: "Receipts", icon: Receipt },
  { href: "/accountant/students", label: "Students", icon: Search },
  { href: "/accountant/admissions", label: "Admissions", icon: UserPlus },
  { href: "/accountant/accounting", label: "Accounting", icon: BookOpen },
  { href: "/accountant/reports", label: "Fee Reports", icon: FileBarChart },
  { href: "/accountant/notices", label: "Notices", icon: Megaphone },
];

const allowedRoles = ["ACCOUNTANT", "ADMIN"];

export default function AccountantLayout({ children }: { children: React.ReactNode }) {
  const [showChangePassword, setShowChangePassword] = useState(false);
  const { user, loading, logout } = useAuth();
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => {
    if (!loading && !user) router.replace("/login");
    if (!loading && user && !allowedRoles.includes(user.role)) router.replace("/");
  }, [user, loading, router]);

  const authorized = !loading && !!user && allowedRoles.includes(user.role);
  // Admissions and fee collection live here (one home per task, W3), and the admin portal
  // links in for them — so an admin needs a way back to their own portal.
  const isAdmin = user?.role === "ADMIN";

  return (
    <div className="min-h-screen bg-surface">
      <header className="bg-primary text-white shadow-md">
        <div className="max-w-[96rem] mx-auto px-4 sm:px-6 py-3 flex items-center justify-between gap-2">
          <div className="flex items-center gap-3">
            <Landmark size={22} />
            <span className="font-display font-bold">Zentara <span className="text-accent-light">शिक्षा</span></span>
            <span className="text-xs bg-amber-400/30 px-2 py-0.5 rounded">Accountant</span>
            {isAdmin && (
              <Link
                href="/admin"
                className="flex items-center gap-1.5 text-xs sm:text-sm font-medium bg-white/15 hover:bg-white/25 px-2.5 py-1 rounded-lg whitespace-nowrap"
              >
                <ArrowLeft size={14} /> Admin Dashboard
              </Link>
            )}
          </div>
          <div className="flex items-center gap-1 sm:gap-4 min-w-0">
            <span className="hidden sm:inline text-sm text-white/70 truncate">{user?.email}</span>
            <button onClick={() => setShowChangePassword(true)} className="p-2 hover:bg-white/10 rounded-lg" title="Change password"><KeyRound size={16} className="text-white/60" /></button>
            <button aria-label="Sign out" onClick={logout} className="p-2 hover:bg-white/10 rounded-lg">
              <LogOut size={16} />
            </button>
          </div>
        </div>
        <nav aria-label="Accountant navigation" className="mx-auto max-w-[96rem] overflow-x-auto px-2 sm:px-6">
          <div className="flex min-w-max gap-1">
            {tabs.map(({ href, label, icon: Icon }) => {
              const active = href === "/accountant" ? pathname === href : pathname === href || pathname.startsWith(`${href}/`);
              return (
                <Link key={href} href={href} aria-current={active ? "page" : undefined}
                  className={`flex shrink-0 items-center gap-2 whitespace-nowrap rounded-t-lg px-4 py-2.5 text-sm font-medium transition-colors ${href.endsWith("/notices") ? "ml-auto" : ""} ${active ? "bg-white text-primary" : "text-white/80 hover:bg-white/10 hover:text-white"}`}>
                  <Icon size={16} aria-hidden />{isAdmin && href === "/accountant/fees" ? "Fee Overview" : label}
                </Link>
              );
            })}
          </div>
        </nav>
      </header>
      {authorized ? children : (
        <div className="flex items-center justify-center py-24">
          <div className="animate-pulse text-primary font-display text-xl">Loading...</div>
        </div>
      )}
      {showChangePassword && <ChangePasswordModal onClose={() => setShowChangePassword(false)} />}
    </div>
  );
}