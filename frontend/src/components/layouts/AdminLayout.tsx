"use client";
import styles from "./AdminWorkspace.module.css";
import ChangePasswordModal from "@/components/ui/ChangePasswordModal";
import { useEffect, useState } from "react";
import { useRouter, usePathname } from "next/navigation";
import Link from "next/link";
import { useAuth } from "@/hooks/useAuth";
import { useSchoolSubscription } from "@/hooks/useSchoolSubscription";
import { canRead, featureForPath } from "@/features/subscriptions/subscriptionTypes";
import { SchoolSubscriptionBanner, SubscriptionFeatureGate, SubscriptionLoadState } from "@/features/subscriptions/SchoolSubscriptionBanner";
import {
  type LucideIcon,
  CreditCard,
  CalendarDays,
  Calendar,
  Layers,
  LayoutGrid,
  BookOpen,
  Building2,
  ClipboardList,
  Settings,
  Users,
  LogOut,
  GraduationCap,
  UserCheck,
  Receipt,
  Megaphone,
  KeyRound,
  ChevronDown,
  ChevronRight,
  Wrench,
  Eye,
  Award,
  Image,
  History,
  Bell,
  Menu,
  X,
} from "lucide-react";

interface NavItem { href: string; label: string; icon: LucideIcon }
interface NavGroup { label: string; items: NavItem[]; collapsible?: boolean }

const navGroups: NavGroup[] = [
  {
    label: "Overview",
    items: [
      { href: "/admin", label: "Dashboard", icon: LayoutGrid },
      { href: "/admin/school-profile", label: "School Profile", icon: Building2 },
      { href: "/admin/subscription", label: "Subscription", icon: CreditCard },
    ],
  },
  {
    label: "People",
    items: [
      { href: "/admin/students", label: "Students", icon: Users },
      { href: "/admin/admissions", label: "Admissions", icon: GraduationCap },
      { href: "/admin/staff", label: "Staff Accounts", icon: KeyRound },
      { href: "/admin/teacher-assignments", label: "Teacher Assignments", icon: UserCheck },
    ],
  },
  {
    label: "Academics",
    collapsible: true,
    items: [
      { href: "/admin/exam-routine", label: "Exam Routine", icon: CalendarDays },
      { href: "/admin/seating", label: "Exam Seating", icon: LayoutGrid },
      { href: "/admin/calendar", label: "Calendar", icon: Calendar },
    ],
  },
  {
    label: "Academic Setup",
    collapsible: true,
    items: [
      { href: "/admin/grades", label: "Grades & Sections", icon: Layers },
      { href: "/admin/subjects", label: "Subjects", icon: BookOpen },
      { href: "/admin/observations", label: "Observation Setup", icon: Eye },
      { href: "/admin/academic-years", label: "Academic Years", icon: CalendarDays },
      { href: "/admin/promotion", label: "Year Setup", icon: GraduationCap },
      { href: "/admin/exam-types", label: "Exam Types", icon: ClipboardList },
      { href: "/admin/grading-policy", label: "Grading Policy", icon: Settings },
    ],
  },
  {
    label: "Results",
    collapsible: true,
    items: [
      { href: "/admin/certificates", label: "Certificates", icon: Award },
      { href: "/admin/report-reprint", label: "Report Cards", icon: History },
      { href: "/admin/parent-results", label: "Parent Report Access", icon: Eye },
      { href: "/admin/report-settings", label: "Report Card Settings", icon: Settings },
    ],
  },
  {
    label: "Finance",
    collapsible: true,
    items: [
      { href: "/accountant/fees", label: "Fee Overview", icon: Receipt },
      { href: "/accountant/receipts", label: "Receipts", icon: Receipt },
      { href: "/accountant/accounting", label: "Accounting Overview", icon: BookOpen },
      { href: "/admin/notices", label: "Notice Board", icon: Megaphone },
    ],
  },
  {
    label: "Website",
    collapsible: true,
    items: [
      { href: "/admin/gallery", label: "Gallery", icon: Image },
      { href: "/admin/announcements", label: "Announcements", icon: Bell },
    ],
  },
];

function matchesPage(pathname: string, href: string) {
  return pathname === href || (href !== "/admin" && pathname.startsWith(href + "/"));
}

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  const [showChangePassword, setShowChangePassword] = useState(false);
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});
  const [navOpen, setNavOpen] = useState(false);
  const { user, loading, logout } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const { data: subscription, error: subscriptionError, mutate: reloadSubscription } = useSchoolSubscription(user?.role === "ADMIN");
  const visibleGroups = navGroups.map(group => ({ ...group, items: group.items.filter(item => canRead(subscription, featureForPath(item.href))) })).filter(group => group.items.length > 0);

  const activeGroup = navGroups.find(group =>
    group.collapsible && group.items.some(item => matchesPage(pathname, item.href)),
  )?.label;

  const [previousPathname, setPreviousPathname] = useState<string | null>(null);
  if (pathname !== previousPathname) {
    setPreviousPathname(pathname);
    setNavOpen(false);
    if (activeGroup && !expandedGroups[activeGroup]) {
      setExpandedGroups({ ...expandedGroups, [activeGroup]: true });
    }
  }

  useEffect(() => {
    if (!loading && !user) router.replace("/login");
    if (!loading && user && user.role !== "ADMIN") router.replace("/");
  }, [user, loading, router]);

  // The sidebar is static — it needs nothing from `user` but the footer's
  // email/role — so it renders on the first paint instead of waiting behind
  // /auth/me. Only the content area is gated, and it gates on the same
  // condition the old full-page check used, so a role mismatch still shows
  // nothing real before the redirect effect fires.
  const authorized = !loading && !!user && user.role === "ADMIN";
  // Protect identity/branding and report/print workflows, even on screen.
  const protectedPages = ["/admin/school-profile", "/admin/report-settings", "/admin/certificates", "/admin/seating"];
  const useWorkspaceStyle = pathname !== "/admin" && !protectedPages.some(path => pathname === path || pathname.startsWith(path + "/"));


  return (
    <div className="min-h-screen flex bg-[#f5f7fa]">
      {navOpen && (
        <div className="fixed inset-0 z-30 bg-black/50 lg:hidden" onClick={() => setNavOpen(false)} aria-hidden="true" />
      )}
      <aside
        className={`fixed inset-y-0 left-0 z-40 w-60 bg-white font-sans text-slate-700 flex flex-col border-r border-slate-200 shrink-0 transition-transform duration-200 lg:sticky lg:top-0 lg:h-screen lg:translate-x-0 ${
          navOpen ? "translate-x-0" : "-translate-x-full invisible lg:visible"
        }`}
      >
        {/* Logo */}
        <div className="px-5 py-4 border-b border-slate-100 flex items-start justify-between">
          <div>
            <h1 className="font-display font-bold text-xl leading-tight text-primary">Zentara <span className="text-accent-light">शिक्षा</span></h1>
            <p className="text-xs text-slate-600 font-medium mt-1">Admin Panel</p>
          </div>
          <button onClick={() => setNavOpen(false)} className="p-1 -m-1 hover:bg-[#f5f7fa] rounded-lg lg:hidden" aria-label="Close menu">
            <X size={18} />
          </button>
        </div>

        {/* Nav */}
        <nav className="flex-1 py-3 px-3 overflow-y-auto space-y-2.5">
          {visibleGroups.map(group => {
            const expanded = !group.collapsible || (expandedGroups[group.label] ?? (group.label === activeGroup));
            const linksId = `admin-nav-${group.label.toLowerCase().replaceAll(" ", "-")}`;

            return (
              <div key={group.label}>
                {group.collapsible ? (
                  <button
                    type="button"
                    aria-expanded={expanded}
                    aria-controls={linksId}
                    onClick={() => setExpandedGroups(groups => ({ ...groups, [group.label]: !expanded }))}
                    className="flex items-center justify-between w-full rounded-lg px-3 py-1.5 mb-1 group hover:bg-[#e4f2ee] transition-colors"
                  >
                    <span className="flex items-center gap-2.5">
                      <Wrench size={17} className="text-slate-600" />
                      <span className="text-sm font-semibold text-slate-700 group-hover:text-teal-800 transition-colors">
                        {group.label}
                      </span>
                    </span>
                    {expanded ? (
                      <ChevronDown size={12} className="text-slate-500" />
                    ) : (
                      <ChevronRight size={12} className="text-slate-500" />
                    )}
                  </button>
                ) : (
                  <p className="text-xs font-semibold text-slate-600 px-3 mb-2">
                    {group.label}
                  </p>
                )}

                <div id={linksId} className="space-y-0.5" hidden={!expanded}>
                  {group.items.map((item) => {
                    const isActive = matchesPage(pathname, item.href);
                    return (
                      <Link
                        key={item.href}
                        href={item.href}
                        aria-current={isActive ? "page" : undefined}
                        className={`flex items-center gap-2.5 px-3 py-2 rounded-lg text-[15px] font-medium transition-colors ${
                          isActive
                            ? "bg-[#e4f2ee] text-teal-800 font-semibold"
                            : "text-slate-700 hover:bg-[#e4f2ee] hover:text-teal-800"
                        }`}
                      >
                        <item.icon size={18} className="shrink-0" />
                        {item.label}
                      </Link>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </nav>

        {/* Brand footer */}
        <div className="px-4 py-2 text-center">
          <p className="text-[11px] text-slate-600 leading-snug">A product of Zentara Labs Pvt Ltd</p>
        </div>

        {/* User footer */}
        <div className="p-4 border-t border-slate-200">
          <div className="flex items-center justify-between">
            <div className="text-xs min-w-0">
              <p className="text-slate-900 font-medium truncate">{user?.email}</p>
              <p className="text-slate-600 text-xs">{user?.role}</p>
            </div>
            <button onClick={() => setShowChangePassword(true)} className="p-2 hover:bg-[#f5f7fa] rounded-lg" title="Change password"><KeyRound size={16} className="text-slate-500" /></button>
            <button
              onClick={logout}
              className="p-2 hover:bg-[#f5f7fa] rounded-lg transition-all shrink-0"
              title="Logout"
            >
              <LogOut size={16} className="text-slate-500" />
            </button>
          </div>
        </div>
      </aside>

      <main className="flex-1 overflow-auto min-w-0">
        <div className="sticky top-0 z-20 flex items-center gap-3 border-b border-slate-200 bg-white px-4 py-3 text-primary lg:hidden">
          <button onClick={() => setNavOpen(true)} className="p-1 -m-1 hover:bg-[#f5f7fa] rounded-lg" aria-label="Open menu" aria-expanded={navOpen}>
            <Menu size={22} />
          </button>
          <span className="font-display font-bold text-lg">Zentara <span className="text-accent-light">शिक्षा</span></span>
        </div>
        <div className={`max-w-7xl mx-auto p-4 sm:p-6 ${pathname === "/admin" ? "lg:px-6" : "lg:px-8"} ${useWorkspaceStyle ? styles.workspace : ""}`}>
          {authorized ? subscription ? <>
            {pathname === "/admin" && <SchoolSubscriptionBanner subscription={subscription}/>}
            <SubscriptionFeatureGate subscription={subscription} feature={featureForPath(pathname)}>{children}</SubscriptionFeatureGate>
          </> : <SubscriptionLoadState error={subscriptionError} retry={() => void reloadSubscription()}/> : (
            <div className="flex items-center justify-center py-24">
              <div className="animate-pulse text-primary font-display text-xl">Loading...</div>
            </div>
          )}
        </div>
      </main>
      {showChangePassword && <ChangePasswordModal onClose={() => setShowChangePassword(false)} />}
    </div>
  );
}
