"use client";
import Link from "next/link";
import useSWR from "swr";
import { School, Users, GraduationCap, Building } from "lucide-react";

interface Stats {
  totalSchools: number;
  activeSchools: number;
  totalUsers: number;
  totalStudents: number;
}

export default function SuperAdminDashboard() {
  const { data: stats, error, isLoading, mutate } = useSWR<Stats>("/super-admin/stats");

  if (isLoading) {
    return <div className="animate-pulse text-gray-400 text-center py-20">Loading dashboard...</div>;
  }
  if (error || !stats) {
    return <div role="alert" className="card p-6 text-center">
      <p>Could not load dashboard totals.</p>
      <button type="button" onClick={() => void mutate()} className="btn-outline mt-3">Retry</button>
    </div>;
  }

  const cards = [
    { label: "Total Schools", value: stats.totalSchools, icon: Building, color: "bg-blue-500", href: "/super-admin/schools" },
    { label: "Active Schools", value: stats.activeSchools, icon: School, color: "bg-green-500", href: "/super-admin/schools?status=active" },
    { label: "Total Users", value: stats.totalUsers, icon: Users, color: "bg-purple-500" },
    { label: "Active Students", value: stats.totalStudents, icon: GraduationCap, color: "bg-amber-500" },
  ];

  return (
    <div>
      <h1 className="text-2xl font-display font-bold text-gray-800 mb-6">Super Admin Dashboard</h1>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {cards.map((card) => {
          const content = (
            <div className="flex items-center gap-4">
              <div className={`w-12 h-12 rounded-xl ${card.color} flex items-center justify-center`}>
                <card.icon size={22} className="text-white" />
              </div>
              <div>
                <p className="text-2xl font-bold text-gray-800">{card.value}</p>
                <p className="text-xs text-gray-500">{card.label}</p>
              </div>
            </div>
          );
          return card.href
            ? <Link key={card.label} href={card.href} className="card block p-5 hover:shadow-md">{content}</Link>
            : <div key={card.label} className="card p-5">{content}</div>;
        })}
      </div>
    </div>
  );
}
