"use client";
import styles from "./AuthPage.module.css";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { api, getErrorMessage, reloadToLogin } from "@/lib/api";

export default function StaffPasswordLinkPage({ setup = false }: { setup?: boolean }) {
  const [submitting, setSubmitting] = useState(false);
  const [complete, setComplete] = useState(false);
  const [error, setError] = useState("");

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError("");
    const fields = new FormData(event.currentTarget);
    const password = String(fields.get("password") ?? "");
    const confirmation = String(fields.get("confirmation") ?? "");
    const token = new URLSearchParams(window.location.hash.slice(1)).get("token");
    if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token)) {
      setError(setup
        ? "This setup link is incomplete. Ask your school administrator for a new link."
        : "This reset link is incomplete. Request a new link from Forgot password.");
      return;
    }
    if (password !== confirmation) {
      setError("The passwords must match.");
      return;
    }
    if (new TextEncoder().encode(password).length > 72) {
      setError("That password exceeds 72 bytes. Try a shorter password.");
      return;
    }
    setSubmitting(true);
    try {
      await api.post(setup ? "/auth/staff/setup" : "/auth/staff/reset-password", { token, password });
      window.history.replaceState(null, "", window.location.pathname);
      setComplete(true);
    } catch (err) {
      setError(getErrorMessage(err, setup ? "Could not complete staff setup." : "Could not reset your password."));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main className={`flex min-h-screen items-center justify-center p-4 ${styles.page}`}>
      <section className="card w-full max-w-md p-6 sm:p-8">
        <h1 className="font-display text-2xl font-bold text-primary">
          {setup ? (complete ? "Your account is ready" : "Set up your staff account") : (complete ? "Password reset" : "Set a new staff password")}
        </h1>
        {complete ? (
          <>
            <p className="mt-2 text-sm text-gray-700">
              {setup ? "Your email is verified. Sign in with the password you just set." : "Sign in with your email and new password."}
            </p>
            <button type="button" onClick={reloadToLogin} className="btn-primary mt-5">Sign in</button>
          </>
        ) : (
          <form method="post" onSubmit={submit} className="mt-5 space-y-4">
            {setup && <p className="text-sm text-gray-700">Choose your password to verify your email and start using your staff account.</p>}
            <label className="block text-sm font-medium text-gray-700">
              New password
              <input className="input mt-1" name="password" required type="password" minLength={8} maxLength={72} autoComplete="new-password" />
              <span className="mt-1 block text-xs font-normal text-gray-600">Use at least 8 characters.</span>
            </label>
            <label className="block text-sm font-medium text-gray-700">
              Confirm password
              <input className="input mt-1" name="confirmation" required type="password" minLength={8} maxLength={72} autoComplete="new-password" />
            </label>
            {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
            <button type="submit" disabled={submitting} className="btn-primary w-full">
              {submitting ? "Saving…" : setup ? "Set password and verify email" : "Reset password"}
            </button>
            {setup ? (
              <p className="text-sm text-gray-600">If your link has expired, ask your school administrator to resend the setup email.</p>
            ) : (
              <Link href="/forgot-password" className={`block text-center ${styles.link}`}>Request a new reset link</Link>
            )}
          </form>
        )}
      </section>
    </main>
  );
}
