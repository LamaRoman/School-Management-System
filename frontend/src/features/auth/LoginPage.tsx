"use client";
import styles from "./AuthPage.module.css";
import { getErrorMessage } from "@/lib/api";
import { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { useAuth } from "@/hooks/useAuth";
import toast from "react-hot-toast";
import { Eye, EyeOff } from "lucide-react";
export default function LoginPage() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const { user, loading, login } = useAuth();
  const router = useRouter();
  useEffect(() => {
    if (!loading && user) {
      router.replace("/");
    }
  }, [user, loading, router]);
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      await login(email, password);
      toast.success("Welcome!");
      router.push("/");
    } catch (err) {
      toast.error(getErrorMessage(err, "Login failed"));
    } finally {
      setSubmitting(false);
    }
  };
  if (loading || user) {
    return (
      <div className={`flex min-h-screen items-center justify-center ${styles.page}`}>
        <div className="animate-pulse text-primary font-display text-xl">Loading...</div>
      </div>
    );
  }
  return (
    <div className={`flex min-h-screen items-center justify-center px-4 ${styles.page} ${styles.login}`}>
      <div className="w-full max-w-md">
        {/* Header */}
        <div className="text-center mb-8">
          <h1 className="font-display text-3xl font-bold text-primary">Zentara <span className="text-accent">शिक्षा</span></h1>
          <p className="text-gray-600 text-base font-medium mt-2">A complete digital solution for modern schools</p>
        </div>
        {/* Form */}
        <div className="card p-6 sm:p-8">
          <form onSubmit={handleSubmit} className="space-y-5">
            <div>
              <label className="label" htmlFor="auth-email">Email</label>
              <input
                type="email"
                id="auth-email"
                autoComplete="email"
                className="input"
                placeholder="admin@school.edu.np"
                value={email}
                onChange={(e) => setEmail(e.target.value.toLowerCase())}
                required
              />
            </div>
            <div>
              <label className="label" htmlFor="auth-password">Password</label>
              <div className={styles.passwordWrap}>
                <input
                  type={showPassword ? "text" : "password"}
                  id="auth-password"
                  autoComplete="current-password"
                  className="input"
                  placeholder="Enter password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className={styles.passwordToggle}
                  aria-label={showPassword ? "Hide password" : "Show password"}
                >
                  {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
            </div>
            <button type="submit" disabled={submitting} className="btn-primary w-full py-3">
              {submitting ? "Signing in..." : "Sign In"}
            </button>
            <Link href="/forgot-password" className={`block text-center ${styles.link}`}>Forgot password?</Link>
          </form>
        </div>
      </div>
      {/* Bottom-center branding */}
      <p className={styles.loginFooter}>A product of Zentara Labs Pvt Ltd</p>
    </div>
  );
}
