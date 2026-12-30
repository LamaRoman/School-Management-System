"use client";
import styles from "./AuthPage.module.css";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { api, getErrorMessage } from "@/lib/api";

export default function ForgotStaffPasswordPage() {
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  const requestLink = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const email = String(new FormData(event.currentTarget).get("email") ?? "").trim();
    setPending(true);
    setNotice("");
    setError("");
    try {
      const response = await api.post<{ message: string }>("/auth/staff/forgot-password", { email });
      setNotice(`${response.message} The link expires after 10 minutes.`);
    } catch (err) {
      setError(getErrorMessage(err, "Could not request a reset link. Try again."));
    } finally {
      setPending(false);
    }
  };

  return (
    <main className={`flex min-h-screen items-center justify-center p-4 ${styles.page}`}>
      <section className="card w-full max-w-md p-6 sm:p-8">
        <h1 className="font-display text-2xl font-bold text-primary">Forgot password</h1>
        <p className="mt-2 text-sm text-gray-700">Teachers and accountants can request a reset link. School admins should contact Zentara Labs.</p>
        <form method="post" onSubmit={requestLink} className="mt-4 space-y-4">
          <label className="block text-sm font-medium text-gray-700">
            Staff email
            <input type="email" name="email" autoComplete="email" required maxLength={320} className="input mt-1" />
          </label>
          {notice && <p role="status" className="text-sm text-gray-700">{notice}</p>}
          {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
          <button type="submit" disabled={pending} className="btn-primary w-full">{pending ? "Requesting…" : "Send reset link"}</button>
          <Link href="/login" className={`block text-center ${styles.link}`}>Back to sign in</Link>
        </form>
      </section>
    </main>
  );
}
