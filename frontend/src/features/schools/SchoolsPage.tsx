"use client";
import DataState from "@/components/ui/DataState";
import { Suspense, useState, type ReactNode } from "react";
import { api, getErrorMessage } from "@/lib/api";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import useSWR from "swr";
import { ArrowLeft, Plus } from "lucide-react";
import SchoolAccessStatus, { getSchoolStatus, type SchoolAccess } from "./SchoolAccessStatus";
import SchoolDetailPage from "./SchoolDetailPage";

interface SchoolItem extends SchoolAccess {
  id: string;
  name: string;
  nameNp?: string;
  code?: string | null;
  address?: string;
}

const emptySchoolForm = { name: "", code: "", adminEmail: "", adminPassword: "" };

function SchoolsList({ children }: { children: ReactNode }) {
  const router = useRouter();
  const { id } = useParams<{ id?: string }>();
  const statusParam = useSearchParams().get("status");
  const status = statusParam === "inactive" ? "suspended" : statusParam;
  const filter = status === "active" || status === "suspended" || status === "scheduled" ? status : "all";
  const filterQuery = filter === "all" ? "" : `?status=${filter}`;
  const schoolsHref = `/super-admin/schools${filterQuery}`;
  const { data: schools = [], error: loadError, isLoading: loading, mutate: fetchSchools } = useSWR<SchoolItem[]>("/super-admin/schools");
  const [query, setQuery] = useState("");
  const [showCreate, setShowCreate] = useState(false);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState("");
  const [form, setForm] = useState(emptySchoolForm);

  const search = query.trim().toLowerCase();
  const visibleSchools = schools.filter((school) =>
    (filter === "all" || getSchoolStatus(school) === filter) &&
    [school.name, school.nameNp, school.code].some((value) => value?.toLowerCase().includes(search)),
  );
  const selectedId = id ?? visibleSchools[0]?.id;
  const active = schools.filter((school) => getSchoolStatus(school) === "active").length;
  const suspended = schools.filter((school) => getSchoolStatus(school) === "suspended").length;
  const scheduled = schools.length - active - suspended;

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreating(true);
    setError("");
    try {
      const created = await api.post<{ school: SchoolItem }>(
        "/super-admin/schools", form,
      );
      setForm(emptySchoolForm);
      setShowCreate(false);
      setQuery("");
      void fetchSchools();
      router.push(`/super-admin/schools/${created.school.id}`);
    } catch (err) {
      setError(getErrorMessage(err, "Failed to create school"));
    } finally {
      setCreating(false);
    }
  };

  return (
    <div>
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-display font-bold text-gray-800">Schools</h1>
          {!loading && !loadError && (
            <p className="mt-1 text-sm text-gray-600">
              {schools.length} {schools.length === 1 ? "school" : "schools"} · {active} active · {suspended} suspended
              {scheduled > 0 && ` · ${scheduled} pending deletion`}
            </p>
          )}
        </div>
        <button
          onClick={() => setShowCreate(!showCreate)}
          disabled={creating}
          aria-expanded={showCreate}
          className="btn-primary shrink-0 text-sm"
        >
          <Plus size={16} /> Add School
        </button>
      </div>

      {!loading && !loadError && <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[
          {label:"Total schools",value:schools.length,tone:"text-slate-900"},
          {label:"Active",value:active,tone:"text-teal-700"},
          {label:"Suspended",value:suspended,tone:"text-amber-700"},
          {label:"Pending deletion",value:scheduled,tone:"text-red-700"},
        ].map(m=><div key={m.label} className="card p-4"><p className="text-sm font-medium text-slate-600">{m.label}</p><p className={`mt-2 text-3xl font-bold tabular-nums ${m.tone}`}>{m.value}</p></div>)}
      </div>}
      {showCreate && (
        <form onSubmit={handleCreate} className="card mb-6 space-y-4 p-5">
          <h2 className="font-semibold text-gray-800">Create school</h2>
          {error && <p role="alert" className="text-red-700 text-sm">{error}</p>}
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            <label className="text-sm font-medium text-gray-700">
              School name
              <input required maxLength={200} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="input mt-1" />
            </label>
            <label className="text-sm font-medium text-gray-700">
              School code
              <input required minLength={2} maxLength={6} placeholder="e.g. GHS" value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase() })} className="input mt-1 uppercase" />
              <span className="mt-1 block text-xs font-normal text-gray-600">Used in receipt numbers.</span>
            </label>
            <label className="text-sm font-medium text-gray-700">
              First admin email
              <input required type="email" maxLength={320} value={form.adminEmail} onChange={(e) => setForm({ ...form, adminEmail: e.target.value })} className="input mt-1" />
            </label>
            <label className="text-sm font-medium text-gray-700">
              Initial admin password
              <input required type="password" minLength={6} maxLength={72} autoComplete="new-password" value={form.adminPassword} onChange={(e) => setForm({ ...form, adminPassword: e.target.value })} className="input mt-1" />
            </label>
          </div>
          <p className="text-sm text-gray-600">Share these credentials with the school admin directly.</p>
          <div className="flex gap-2">
            <button type="submit" disabled={creating} className="btn-primary">
              {creating ? "Creating…" : "Create school"}
            </button>
            <button type="button" disabled={creating} onClick={() => setShowCreate(false)} className="btn-ghost">Cancel</button>
          </div>
        </form>
      )}

      <div className="grid items-start gap-4 md:grid-cols-[minmax(16rem,0.9fr)_minmax(0,1.25fr)]">
        <section aria-label="School directory" className={`card min-w-0 ${id ? "hidden md:block" : ""}`}>
          <div className="flex flex-wrap gap-2 border-b border-gray-100 p-3">
            <input
              type="search"
              aria-label="Search schools"
              placeholder="Search by name or code"
              className="input min-w-36 flex-1"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <select
              aria-label="School status"
              className="input sm:w-auto"
              value={filter}
              onChange={(e) => {
                const nextFilter = e.target.value === "all" ? "" : `?status=${e.target.value}`;
                router.replace(`/super-admin/schools${nextFilter}`, { scroll: false });
              }}
            >
              <option value="all">All schools</option>
              <option value="active">Active</option>
              <option value="suspended">Suspended</option>
              <option value="scheduled">Deletion scheduled</option>
            </select>
          </div>
          {loading ? (
            <DataState kind="loading" title="Loading schools…"/>
          ) : loadError ? (
            <DataState kind="error" title="Could not load schools" retry={() => void fetchSchools()}/>
          ) : visibleSchools.length === 0 ? (
            <DataState kind="empty" title={schools.length === 0 ? "No schools yet" : "No matching schools"} detail={schools.length === 0 ? "Add a school to get started." : "Try a different search or status filter."}/>
          ) : (
            <ul className="space-y-1 p-2">
              {visibleSchools.map((school) => (
                <li key={school.id}>
                  <Link
                    href={`/super-admin/schools/${school.id}${filterQuery}`}
                    aria-current={id === school.id ? "page" : undefined}
                    className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-3 hover:bg-[#e4f2ee] ${selectedId === school.id ? "border-teal-200 bg-[#e4f2ee]" : "border-transparent"}`}
                  >
                    <div className="min-w-0 wrap-break-word">
                      <p className="text-sm font-semibold text-gray-800">{school.name}</p>
                      <p className="text-xs text-gray-600">{[school.code, school.address].filter(Boolean).join(" · ")}</p>
                    </div>
                    <SchoolAccessStatus school={school} />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
        {id ? (
          <div className="min-w-0">
            <Link href={schoolsHref} className="mb-3 inline-flex items-center gap-1 text-sm text-primary md:hidden">
              <ArrowLeft size={14} aria-hidden="true" /> Back to Schools
            </Link>
            {children}
          </div>
        ) : selectedId && (
          <div className="hidden min-w-0 md:block">
            <SchoolDetailPage key={selectedId} id={selectedId} />
          </div>
        )}
      </div>
    </div>
  );
}

export default function SchoolsPage({ children }: { children: ReactNode }) {
  return <Suspense fallback={<div className="card p-6 text-center">Loading schools...</div>}>
    <SchoolsList>{children}</SchoolsList>
  </Suspense>;
}
