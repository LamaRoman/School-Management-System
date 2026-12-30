"use client";

import { useState, type FormEvent } from "react";
import { ChevronDown, Copy } from "lucide-react";
import toast from "react-hot-toast";
import { api, getErrorMessage } from "@/lib/api";

export default function SchoolWebsiteIntegration({ school, onSaved }: {
  school: {
    id: string;
    code?: string | null;
    websiteUrl?: string | null;
    hasWebsiteRevalidateSecret?: boolean;
    deleteAfter?: string | null;
  };
  onSaved: () => void;
}) {
  const [secret, setSecret] = useState("");
  const [saving, setSaving] = useState(false);

  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const websiteUrl = String(new FormData(event.currentTarget).get("websiteUrl") ?? "").trim();
    const websiteRevalidateSecret = secret.trim();
    if (websiteUrl && !school.code) {
      toast.error("Set a school code in Edit school before connecting a website.");
      return;
    }
    setSaving(true);
    try {
      await api.put(`/super-admin/schools/${school.id}`, {
        websiteUrl,
        ...(websiteRevalidateSecret ? { websiteRevalidateSecret } : {}),
      });
      setSecret("");
      onSaved();
      toast.success("Website integration saved");
    } catch (err) {
      toast.error(getErrorMessage(err, "Could not save website integration"));
    } finally {
      setSaving(false);
    }
  };

  const copyId = async () => {
    try {
      await navigator.clipboard.writeText(school.id);
      toast.success("Internal school ID copied");
    } catch {
      toast.error("Could not copy the ID. Select it and copy it manually.");
    }
  };

  return (
    <details className="group mt-4 border-t border-gray-100 pt-4">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-2 font-semibold text-gray-800">
        Website integration
        <ChevronDown size={16} aria-hidden="true" className="shrink-0 group-open:rotate-180" />
      </summary>
      <div className="mt-3 space-y-4">
        {!school.deleteAfter && (
          <form method="post" onSubmit={save} className="space-y-3">
            <label className="block text-sm font-medium text-gray-700">
              Public website URL
              <input name="websiteUrl" type="url" defaultValue={school.websiteUrl ?? ""} placeholder="https://theschool.com" className="input mt-1" />
            </label>
            <div>
              <label className="block text-sm font-medium text-gray-700" htmlFor={`website-secret-${school.id}`}>Website revalidation secret</label>
              <div className="mt-1 flex flex-wrap gap-2">
                <input
                  id={`website-secret-${school.id}`}
                  type="text"
                  autoComplete="off"
                  spellCheck={false}
                  value={secret}
                  onChange={event => setSecret(event.target.value)}
                  placeholder={school.hasWebsiteRevalidateSecret ? "Secret configured" : undefined}
                  className="input min-w-36 flex-1"
                />
                <button type="button" onClick={() => setSecret(crypto.randomUUID())} className="btn-ghost">Generate</button>
              </div>
              <p className="mt-1 text-xs text-gray-600">
                {school.hasWebsiteRevalidateSecret ? "Leave blank to keep the current secret. " : ""}
                Match the website&apos;s <code>REVALIDATE_SECRET</code> to receive gallery updates.
              </p>
            </div>
            <button type="submit" disabled={saving} className="btn-outline">{saving ? "Saving…" : "Save website settings"}</button>
          </form>
        )}
        <div className="text-sm text-gray-700">
          <p className="font-medium">Internal school ID</p>
          <div className="mt-1 flex flex-wrap items-center gap-2">
            <code className="wrap-anywhere text-xs">{school.id}</code>
            <button type="button" onClick={copyId} className="btn-ghost"><Copy size={14} aria-hidden="true" /> Copy ID</button>
          </div>
          <p className="mt-1 text-xs text-gray-600">
            Use the school code for public website URLs when available.
          </p>
        </div>
      </div>
    </details>
  );
}
