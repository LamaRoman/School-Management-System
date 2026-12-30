"use client";

import { useState, type FormEvent } from "react";
import { api, getErrorMessage } from "@/lib/api";
import { notifySetupEmailResult } from "./StaffSetupControls";

export default function TeacherAccountForm({ teacher, onClose, onSaved }: {
  teacher: {
    id: string;
    name: string;
    email?: string;
    isActive: boolean;
    user?: { id: string } | null;
  };
  onClose: () => void;
  onSaved: () => void;
}) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (teacher.user) return;
    const fields = new FormData(event.currentTarget);
    setSaving(true);
    setError("");
    try {
      const { setupEmailSent } = await api.post<{ setupEmailSent: boolean }>(`/teachers/${teacher.id}/setup-email`, {
        email: String(fields.get("email") ?? "").trim(),
      });
      notifySetupEmailResult(setupEmailSent, teacher.isActive);
      onSaved();
      onClose();
    } catch (err) {
      setError(getErrorMessage(err, "Could not update this teacher’s account."));
    } finally {
      setSaving(false);
    }
  };

  if (teacher.user) return null;
  return (
    <form method="post" onSubmit={submit} className="card mb-6 space-y-3 p-5">
      <h3 className="font-semibold text-primary">Create teacher login</h3>
      <p className="text-sm text-gray-700">
        {`Enter the email ${teacher.name} will use to set their own password.`}
      </p>
      {!teacher.isActive && (
        <p className="text-sm text-gray-700">The setup email can be sent after the teacher is reactivated.</p>
      )}
      <label className="block max-w-sm text-sm font-medium text-gray-700">
        Login email
        <input className="input mt-1" name="email" type="email" required defaultValue={teacher.email ?? ""} />
      </label>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="submit" className="btn-primary" disabled={saving}>
          {saving ? "Saving…" : "Create login"}
        </button>
        <button type="button" className="btn-ghost" disabled={saving} onClick={onClose}>Cancel</button>
      </div>
    </form>
  );
}
