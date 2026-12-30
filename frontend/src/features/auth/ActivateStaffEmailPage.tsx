"use client";
import styles from "./AuthPage.module.css";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { api, getErrorMessage } from "@/lib/api";
import { useAuth } from "@/hooks/useAuth";

export default function ActivateStaffEmailPage() {
  const [pending, setPending] = useState(false);
  const [complete, setComplete] = useState(false);
  const [error, setError] = useState("");
  const { user, refreshProfile } = useAuth();
  const router = useRouter();

  const activate = async () => {
    const token = new URLSearchParams(window.location.hash.slice(1)).get("token");
    if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token)) {
      setError("This activation link is incomplete. Sign in to request a new one.");
      return;
    }
    setPending(true);
    setError("");
    try {
      await api.post("/auth/staff/activation", { token });
      window.history.replaceState(null, "", window.location.pathname);
      setComplete(true);
    } catch (err) {
      setError(getErrorMessage(err, "Could not activate your email."));
    } finally {
      setPending(false);
    }
  };

  const continueToDashboard = async () => {
    if (user) await refreshProfile().catch(() => {});
    router.replace("/");
  };

  return (
    <main className={`flex min-h-screen items-center justify-center p-4 ${styles.page}`}>
      <section className="card w-full max-w-md p-6 sm:p-8">
        <h1 className="font-display text-2xl font-bold text-primary">{complete ? "Email activated" : "Activate your staff email"}</h1>
        <p className="mt-2 text-sm text-gray-700">
          {complete ? "Your dashboard is unlocked." : "Confirm your email to unlock your staff dashboard."}
        </p>
        {error && <p role="alert" className="mt-3 text-sm text-red-700">{error}</p>}
        <div className="mt-5 flex flex-wrap gap-2">
          {complete ? (
            <button type="button" onClick={continueToDashboard} className="btn-primary">Continue to Zentara</button>
          ) : (
            <>
              <button type="button" onClick={activate} disabled={pending} className="btn-primary">{pending ? "Activating…" : "Activate email"}</button>
              <Link href="/" className="btn-ghost">Back to Zentara</Link>
            </>
          )}
        </div>
      </section>
    </main>
  );
}
