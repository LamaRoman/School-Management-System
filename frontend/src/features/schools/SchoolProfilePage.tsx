"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import useSWR from "swr";
import toast from "react-hot-toast";
import { api, getErrorMessage } from "@/lib/api";

const fields = [
  { key: "nameNp", label: "School name in Nepali", type: "text", limit: 200 },
  { key: "address", label: "Address", type: "text", limit: 500 },
  { key: "phone", label: "Phone", type: "tel", limit: 30 },
  { key: "email", label: "School contact email", type: "email", limit: 320 },
  { key: "estdYear", label: "Established year", type: "text", limit: 10 },
  { key: "motto", label: "Motto", type: "text", limit: 500 },
] as const;

type ProfileField = typeof fields[number]["key"];
type SchoolProfile = { id: string; name: string; code?: string | null } & Record<ProfileField, string | null>;

export default function SchoolProfilePage() {
  const { data: school, error, mutate } = useSWR<SchoolProfile>("/school");
  const [saving, setSaving] = useState(false);

  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const profile = Object.fromEntries(fields.map(({ key }) => [key, String(data.get(key) ?? "").trim()]));
    setSaving(true);
    try {
      const saved = await api.put<SchoolProfile>("/school", profile);
      await mutate(saved, { revalidate: false });
      toast.success("School profile saved");
    } catch (err) {
      toast.error(getErrorMessage(err, "Could not save school profile"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="max-w-3xl min-w-0 font-sans text-slate-800" aria-labelledby="school-profile-title">
      <h1 id="school-profile-title" className="text-[26px] sm:text-3xl font-sans font-bold tracking-tight text-slate-900">School Profile</h1>
      <p className="mt-2 text-sm text-slate-600">Update your school details for records and printed documents.</p>
      <div className="mt-5 rounded-xl border border-slate-200 bg-white p-4 sm:p-6">
        {school ? (
          <form method="post" onSubmit={save} key={school.id}>
            {school.code && <p className="mb-5 rounded-lg border border-teal-100 bg-[#edf6f3] p-3 text-sm text-slate-700">School code <strong>{school.code}</strong></p>}
            <div className="grid gap-4 sm:grid-cols-2 sm:gap-5 min-w-0">
              <label className="block min-w-0 text-sm font-semibold text-slate-700">
                School name
                <input type="text" value={school.name} readOnly disabled className="mt-1.5 block min-h-[44px] w-full min-w-0 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm font-normal text-slate-700 cursor-not-allowed" />
                <span className="mt-1.5 block text-xs font-normal text-slate-500">Managed by Super Admin.</span>
              </label>
              {fields.map(({ key, label, type, limit }) => (
                <label key={key} className={`block min-w-0 text-sm font-semibold text-slate-700 ${key === "motto" || key === "address" ? "sm:col-span-2" : ""}`}>
                  {label}
                  <input name={key} type={type} maxLength={limit} defaultValue={school[key] ?? ""} className="mt-1.5 block min-h-[44px] w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm font-normal text-slate-800 focus:outline-none focus:border-teal-700 focus:ring-2 focus:ring-teal-100" />
                </label>
              ))}
            </div>
            <button type="submit" className="mt-6 inline-flex min-h-[44px] w-full sm:w-auto items-center justify-center rounded-lg bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-teal-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700 disabled:opacity-50" disabled={saving}>
              {saving ? "Saving…" : "Save school profile"}
            </button>
          </form>
        ) : error ? (
          <div role="alert" className="text-sm">
            <p>Could not load the school profile.</p>
            <button type="button" className="mt-3 inline-flex min-h-[40px] items-center rounded-lg border border-teal-200 px-4 py-2 text-sm font-semibold text-teal-800 hover:bg-[#e4f2ee] focus-visible:outline-2 focus-visible:outline-teal-700" onClick={() => void mutate()}>Retry</button>
          </div>
        ) : (
          <p className="text-sm text-gray-600">Loading school profile…</p>
        )}
      </div>
      <p className="mt-4 text-sm text-slate-600 leading-relaxed">
        Manage your school logo in <Link className="font-semibold text-teal-800 underline decoration-teal-500 underline-offset-2 hover:text-teal-900 focus-visible:outline-2 focus-visible:outline-teal-700" href="/admin/report-settings">Report Card Settings</Link>.
      </p>
    </section>
  );
}
