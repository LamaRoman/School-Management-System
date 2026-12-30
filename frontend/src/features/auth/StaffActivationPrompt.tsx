"use client";
import styles from "./AuthPage.module.css";

import { useEffect, useState } from "react";
import { Mail } from "lucide-react";
import { api, getErrorMessage } from "@/lib/api";
import { useAuth } from "@/hooks/useAuth";

export default function StaffActivationPrompt() {
  const { user, refreshProfile, logout } = useAuth();
  const [pending, setPending] = useState<"resend" | "check" | null>(null);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    const check = () => { void refreshProfile().catch(() => {}); };
    window.addEventListener("focus", check);
    return () => window.removeEventListener("focus", check);
  }, [refreshProfile]);

  const run = async (action: "resend" | "check") => {
    setPending(action);
    setError("");
    setNotice("");
    try {
      if (action === "resend") {
        const response = await api.post<{ message: string }>("/auth/staff/activation/resend", {});
        setNotice(response.message);
      }
      if (!(await refreshProfile()).emailVerified && action === "check") {
        setNotice("Email verification is still pending. Check your inbox for the activation link.");
      }
    } catch (err) {
      setError(getErrorMessage(err, "Could not check your email activation. Try again."));
    } finally {
      setPending(null);
    }
  };

  return (
    <main className={`flex min-h-screen items-center justify-center p-4 ${styles.page}`}>
      <section className="card w-full max-w-md p-6 sm:p-8">
        <Mail className="mb-3 text-primary" size={24} aria-hidden="true" />
        <h1 className="font-display text-2xl font-bold text-primary">Activate your email</h1>
        <p className="mt-2 wrap-anywhere text-sm text-gray-700">
          Open the activation link sent to <strong>{user?.email}</strong> to unlock your dashboard.
          The link expires after 10 minutes.
        </p>
        <div className="mt-5 flex flex-wrap gap-2">
          <button type="button" className="btn-primary" disabled={pending !== null} onClick={() => void run("resend")}>
            {pending === "resend" ? "Sending…" : "Resend activation email"}
          </button>
          <button type="button" className="btn-outline" disabled={pending !== null} onClick={() => void run("check")}>
            {pending === "check" ? "Checking…" : "I’ve activated my email"}
          </button>
        </div>
        {notice && <p role="status" className="mt-3 text-sm text-gray-700">{notice}</p>}
        {error && <p role="alert" className="mt-3 text-sm text-red-700">{error}</p>}
        <button type="button" onClick={logout} className="btn-ghost mt-3">Sign out</button>
      </section>
    </main>
  );
}
