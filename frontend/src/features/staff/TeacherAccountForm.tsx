"use client";

import { useState, type FormEvent } from "react";
import toast from "react-hot-toast";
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
  const needsAccount = !teacher.user;

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    setSaving(true);
    setError("");
    try {
      if (needsAccount) {
        const { setupEmailSent } = await api.post<{ setupEmailSent: boolean }>(`/teachers/${teacher.id}/setup-email`, {
          email: String(fields.get("email") ?? "").trim(),
        });
        notifySetupEmailResult(setupEmailSent, teacher.isActive);
      } else {
        await api.post(`/teachers/${teacher.id}/reset-password`, { newPassword: String(fields.get("password") ?? "") });
        toast.success("Password reset");
      }
      onSaved();
      onClose();
    } catch (err) {
      setError(getErrorMessage(err, "Could not update this teacher’s account."));
    } finally {
      setSaving(false);
    }
  };

  return (
    <form method="post" onSubmit={submit} className="card mb-6 space-y-3 p-5">
      <h3 className="font-semibold text-primary">{needsAccount ? "Create teacher login" : "Reset password"}</h3>
      <p className="text-sm text-gray-700">
        {needsAccount
          ? `Enter the email ${teacher.name} will use to set their own password.`
          : `Set a new password for ${teacher.name}.`}
      </p>
      {needsAccount && !teacher.isActive && (
        <p className="text-sm text-gray-700">The setup email can be sent after the teacher is reactivated.</p>
      )}
      {needsAccount ? (
        <label className="block max-w-sm text-sm font-medium text-gray-700">
          Login email
          <input className="input mt-1" name="email" type="email" required defaultValue={teacher.email ?? ""} />
        </label>
      ) : (
        <label className="block max-w-sm text-sm font-medium text-gray-700">
          New password
          <input className="input mt-1" name="password" type="password" minLength={6} maxLength={72} required autoComplete="new-password" />
        </label>
      )}
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="submit" className="btn-primary" disabled={saving}>
          {saving ? "Saving…" : needsAccount ? "Create login" : "Reset password"}
        </button>
        <button type="button" className="btn-ghost" disabled={saving} onClick={onClose}>Cancel</button>
      </div>
    </form>
  );
}
