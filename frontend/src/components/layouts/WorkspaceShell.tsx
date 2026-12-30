"use client";

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ArrowLeft, KeyRound, LogOut, Menu, X, type LucideIcon } from "lucide-react";
import styles from "./AdminWorkspace.module.css";

export type WorkspaceNavItem = { href: string; label: string; icon: LucideIcon; badge?: number; children?: WorkspaceNavItem[] };

export default function WorkspaceShell({
  roleLabel, navItems, userLabel, onChangePassword, onLogout, returnHref, padded = false,
  useWorkspaceStyle = true, children,
}: {
  roleLabel: string;
  navItems: WorkspaceNavItem[];
  userLabel?: string;
  onChangePassword: () => void;
  onLogout: () => void;
  returnHref?: string;
  padded?: boolean;
  useWorkspaceStyle?: boolean;
  children: ReactNode;
}) {
  const pathname = usePathname();
  const [navOpen, setNavOpen] = useState(false);
  useEffect(() => { setNavOpen(false); }, [pathname]);

  return (
    <div className="min-h-screen flex bg-[#f5f7fa] print:block print:bg-white">
      {navOpen && <div className="fixed inset-0 z-30 bg-black/50 lg:hidden print:hidden" onClick={() => setNavOpen(false)} aria-hidden="true" />}
      <aside className={`fixed inset-y-0 left-0 z-40 flex w-60 shrink-0 flex-col border-r border-slate-200 bg-white font-sans text-slate-700 transition-transform duration-200 lg:sticky lg:top-0 lg:h-screen lg:translate-x-0 print:hidden ${navOpen ? "translate-x-0" : "-translate-x-full invisible lg:visible"}`}>
        <div className="flex items-start justify-between border-b border-slate-100 px-5 py-4">
          <div>
            <div className="font-display text-sm font-bold leading-tight text-primary">Zentara <span className="text-accent-light">शिक्षा</span></div>
            <p className="mt-1 text-xs font-medium text-slate-600">{roleLabel}</p>
          </div>
          <button type="button" onClick={() => setNavOpen(false)} aria-label="Close menu" className="rounded-lg p-1 hover:bg-[#e4f2ee] lg:hidden"><X size={18}/></button>
        </div>
        <nav aria-label={`${roleLabel} navigation`} className="flex-1 space-y-1 overflow-y-auto px-3 py-4">
          <p className="mb-2 px-3 text-xs font-semibold text-slate-600">Workspace</p>
          {returnHref && <Link href={returnHref} className="mb-3 flex items-center gap-2.5 rounded-lg border border-teal-100 bg-teal-50 px-3 py-2 text-[15px] font-semibold text-teal-800 hover:bg-[#e4f2ee]"><ArrowLeft size={17}/>Admin Dashboard</Link>}
          {navItems.map(item => {
            const isRoot = item.href === "/accountant" || item.href === "/super-admin";
            const active = pathname === item.href || (!isRoot && pathname.startsWith(item.href + "/"));
            const children = item.children ?? [];
            const childActive = children.some(child => pathname === child.href || pathname.startsWith(child.href + "/"));
            return <div key={item.href}>
              <Link href={item.href} aria-current={active ? "page" : undefined} className={`flex items-center gap-2.5 rounded-lg px-3 py-2.5 text-[15px] font-medium transition-colors ${active||childActive ? "bg-[#e4f2ee] text-teal-800 font-semibold" : "text-slate-700 hover:bg-[#e4f2ee] hover:text-teal-800"}`}><item.icon size={18} className="shrink-0"/>{item.label}{!!item.badge&&<span aria-label={item.badge+" pending payments"} className="ml-auto rounded-full bg-amber-100 px-2 py-0.5 text-xs font-bold text-amber-900">{item.badge>99?"99+":item.badge}</span>}</Link>
              {(active||childActive)&&children.length>0&&<ul aria-label={`${item.label} pages`} className="ml-5 mt-1 space-y-1 border-l border-teal-100 pl-2">{children.map(child=>{const selected=pathname===child.href||pathname.startsWith(child.href+"/");return <li key={child.href}><Link href={child.href} aria-current={selected?"page":undefined} className={`flex items-center gap-2 rounded-lg px-3 py-2.5 text-sm ${selected?"bg-[#e4f2ee] font-semibold text-teal-800":"text-slate-600 hover:bg-[#e4f2ee] hover:text-teal-800"}`}><child.icon size={16}/>{child.label}</Link></li>})}</ul>}
            </div>;
          })}
        </nav>
        <p className="px-4 py-2 text-center text-[11px] leading-snug text-slate-600">A product of Zentara Labs Pvt Ltd</p>
        <div className="flex items-center gap-1 border-t border-slate-200 p-3">
          <div className="min-w-0 flex-1"><p title={userLabel} className="truncate text-xs font-medium text-slate-900">{userLabel}</p><p className="text-xs text-slate-600">{roleLabel}</p></div>
          <button type="button" onClick={onChangePassword} aria-label="Change password" title="Change password" className="rounded-lg p-2 text-slate-600 hover:bg-[#e4f2ee]"><KeyRound size={17}/></button>
          <button type="button" onClick={onLogout} aria-label="Sign out" title="Sign out" className="rounded-lg p-2 text-slate-600 hover:bg-[#e4f2ee]"><LogOut size={17}/></button>
        </div>
      </aside>
      <div className="min-w-0 flex-1 overflow-auto print:overflow-visible">
        <div className="sticky top-0 z-20 flex items-center gap-3 border-b border-slate-200 bg-white px-4 py-3 text-primary lg:hidden print:hidden">
          <button type="button" onClick={() => setNavOpen(true)} aria-label="Open menu" aria-expanded={navOpen} className="rounded-lg p-1 hover:bg-[#e4f2ee]"><Menu size={22}/></button>
          <span className="font-display text-sm font-bold">Zentara <span className="text-accent-light">शिक्षा</span></span>
          <span className="ml-auto text-xs font-medium text-slate-600">{roleLabel}</span>
        </div>
        <div className={`${padded ? "mx-auto max-w-7xl p-4 sm:p-6" : ""} ${useWorkspaceStyle ? styles.workspace : ""}`}>{children}</div>
      </div>
    </div>
  );
}
