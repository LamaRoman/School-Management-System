"use client";

import { useState } from "react";
import toast from "react-hot-toast";
import { api, getErrorMessage } from "@/lib/api";

export function notifySetupEmailResult(setupEmailSent: boolean, active = true) {
  if (setupEmailSent) toast.success("Staff account created and setup email sent.");
  else if (!active) toast.success("Staff account created. Reactivate it to send the setup email.");
  else toast.error("Account created, but email delivery failed. Use Resend setup email to try again.");
}

export function StaffAccountStatus({ active, pending }: { active: boolean; pending?: boolean }) {
  const status = !active
    ? { label: "Inactive", style: "bg-red-50 text-red-600" }
    : pending
      ? { label: "Pending setup", style: "bg-amber-50 text-amber-800" }
      : { label: "Active", style: "bg-emerald-50 text-emerald-700" };
  return <span className={`shrink-0 whitespace-nowrap rounded-full px-2 py-0.5 text-xs ${status.style}`}>{status.label}</span>;
}

export function ResendStaffSetupButton({ path, onRefresh }: { path: string; onRefresh: () => void }) {
  const [sending, setSending] = useState(false);
  const resend = async () => {
    setSending(true);
    try {
      await api.post(path, {});
      toast.success("Setup email sent. The new link expires in 48 hours.");
    } catch (err) {
      toast.error(getErrorMessage(err, "Could not resend the setup email."));
    } finally {
      setSending(false);
      onRefresh();
    }
  };
  return (
    <button type="button" onClick={resend} disabled={sending} className="btn-ghost whitespace-nowrap text-xs">
      {sending ? "Sending…" : "Resend setup email"}
    </button>
  );
}
