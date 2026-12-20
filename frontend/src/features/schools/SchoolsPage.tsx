"use client";
import { Suspense, useState } from "react";
import { api, getErrorMessage } from "@/lib/api";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import useSWR from "swr";
import { Plus, School, Users, GraduationCap, ChevronRight } from "lucide-react";

interface SchoolItem {
  id: string;
  name: string;
  nameNp?: string;
  code?: string | null;
  address?: string;
  phone?: string;
  email?: string;
  isActive: boolean;
  deleteAfter?: string | null;
  studentCount: number;
  _count: { users: number; teachers: number; academicYears: number };
}

function SchoolsList() {
  const router = useRouter();
  const statusParam = useSearchParams().get("status");
  const status = statusParam === "active" || statusParam === "inactive" ? statusParam : "all";
  const { data: schools = [], error: loadError, isLoading: loading, mutate: fetchSchools } = useSWR<SchoolItem[]>("/super-admin/schools");
  const [query, setQuery] = useState("");
  const [showCreate, setShowCreate] = useState(false);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState("");
  const [form, setForm] = useState({
    name: "", nameNp: "", code: "", address: "", phone: "", email: "", estdYear: "", motto: "",
    adminEmail: "", adminPassword: "",
  });

  const search = query.trim().toLowerCase();
  const visibleSchools = schools.filter((school) =>
    (status === "all" || school.isActive === (status === "active")) &&
    [school.name, school.nameNp, school.code].some((value) => value?.toLowerCase().includes(search)),
  );

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreating(true);
    setError("");
    try {
      await api.post("/super-admin/schools", form);
      setForm({ name: "", nameNp: "", code: "", address: "", phone: "", email: "", estdYear: "", motto: "", adminEmail: "", adminPassword: "" });
      setShowCreate(false);
      void fetchSchools();
    } catch (err) {
      setError(getErrorMessage(err, "Failed to create school"));
    } finally {
      setCreating(false);
    }
  };

  return (
    <div>
      <div className="flex items-center justify-between mb-6">
        <h1 className="text-2xl font-display font-bold text-gray-800">Schools</h1>
        <button
          onClick={() => setShowCreate(!showCreate)}
          className="btn-primary text-sm"
        >
          <Plus size={16} /> Add School
        </button>
      </div>

      {showCreate && (
        <form onSubmit={handleCreate} className="bg-white rounded-xl shadow-sm border border-gray-100 p-6 mb-6 space-y-4">
          <h2 className="font-semibold text-gray-800 mb-2">Create New School</h2>
          {error && <p className="text-red-500 text-sm">{error}</p>}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <input required placeholder="School Name *" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="border rounded-lg px-3 py-2 text-sm" />
            <input placeholder="Name (Nepali)" value={form.nameNp} onChange={(e) => setForm({ ...form, nameNp: e.target.value })} className="border rounded-lg px-3 py-2 text-sm" />
            {/* S6b-i — labelled * like School Name and Admin Email beside it, but had no `required`, so leaving it blank surfaced a raw zod "String must contain at least 2 character(s)" instead of the field saying it is needed. */}
            <input required minLength={2} placeholder="School Code (e.g. GHS, SPS) — used in receipt numbers *" value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase() })} maxLength={6} className="border rounded-lg px-3 py-2 text-sm uppercase" />
            <input placeholder="Address" value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} className="border rounded-lg px-3 py-2 text-sm" />
            <input placeholder="Phone" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} className="border rounded-lg px-3 py-2 text-sm" />
            <input placeholder="Email" type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value.toLowerCase() })} className="border rounded-lg px-3 py-2 text-sm" />
            <input placeholder="Established Year" value={form.estdYear} onChange={(e) => setForm({ ...form, estdYear: e.target.value })} className="border rounded-lg px-3 py-2 text-sm" />
          </div>
          <hr className="my-2" />
          <p className="text-xs text-gray-500 font-medium uppercase tracking-wider">Admin Account</p>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <input required placeholder="Admin Email *" type="email" value={form.adminEmail} onChange={(e) => setForm({ ...form, adminEmail: e.target.value.toLowerCase() })} className="border rounded-lg px-3 py-2 text-sm" />
            <input required minLength={6} maxLength={72} autoComplete="new-password" placeholder="Admin Password *" type="password" value={form.adminPassword} onChange={(e) => setForm({ ...form, adminPassword: e.target.value })} className="border rounded-lg px-3 py-2 text-sm" />
          </div>
          <div className="flex gap-2">
            <button type="submit" disabled={creating} className="px-4 py-2 bg-gray-900 text-white rounded-lg text-sm hover:bg-gray-800 disabled:opacity-50">
              {creating ? "Creating..." : "Create School"}
            </button>
            <button type="button" onClick={() => setShowCreate(false)} className="px-4 py-2 border rounded-lg text-sm text-gray-600 hover:bg-gray-50">Cancel</button>
          </div>
        </form>
      )}

      <div className="mb-4 grid gap-3 sm:grid-cols-[1fr_auto]">
        <input
          type="search"
          aria-label="Search schools"
          placeholder="Search by school name or code"
          className="input"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <select
          aria-label="School status"
          className="input"
          value={status}
          onChange={(e) => router.replace(e.target.value === "all" ? "/super-admin/schools" : `/super-admin/schools?status=${e.target.value}`, { scroll: false })}
        >
          <option value="all">All schools</option>
          <option value="active">Active</option>
          <option value="inactive">Inactive</option>
        </select>
      </div>

      {loading ? (
        <div className="text-gray-400 text-center py-10">Loading schools...</div>
      ) : loadError ? (
        <div className="card p-6 text-center" role="alert">
          <p>Could not load schools.</p>
          <button type="button" onClick={() => void fetchSchools()} className="btn-outline mt-3">Retry</button>
        </div>
      ) : schools.length === 0 ? (
        <div className="text-gray-400 text-center py-10">No schools yet. Create one above.</div>
      ) : visibleSchools.length === 0 ? (
        <div className="card p-6 text-center text-gray-500">No schools match your search or status filter.</div>
      ) : (
        <div className="space-y-3">
          {visibleSchools.map((school) => (
            <Link
              key={school.id}
              href={`/super-admin/schools/${school.id}`}
              className="card flex flex-wrap items-center justify-between gap-3 p-4 hover:shadow-md group"
            >
              <div className="flex items-center gap-4">
                <div className={`w-12 h-12 shrink-0 rounded-xl flex items-center justify-center ${school.isActive ? "bg-blue-500" : "bg-gray-400"}`}>
                  <School size={22} className="text-white" />
                </div>
                <div>
                  <h3 className="font-semibold text-gray-800">{school.name}</h3>
                  <p className="text-xs text-gray-500">{[school.code, school.address].filter(Boolean).join(" · ")}</p>
                  {!school.isActive && <span className="text-[10px] bg-red-100 text-red-600 px-2 py-0.5 rounded-full font-medium">{school.deleteAfter ? "Deletion scheduled" : "Inactive"}</span>}
                </div>
              </div>
              <div className="flex items-center gap-3 sm:gap-5">
                <div className="flex items-center gap-1 text-sm text-gray-500">
                  <GraduationCap size={14} aria-hidden="true" /> {school.studentCount} students
                </div>
                <div className="flex items-center gap-1 text-sm text-gray-500">
                  <Users size={14} aria-hidden="true" /> {school._count.users} users
                </div>
                <ChevronRight size={16} className="text-gray-300 group-hover:text-gray-500 transition-colors" />
              </div>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}

export default function SchoolsPage() {
  return <Suspense fallback={<div className="card p-6 text-center">Loading schools...</div>}>
    <SchoolsList />
  </Suspense>;
}
