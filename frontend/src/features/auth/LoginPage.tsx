"use client";
import styles from "./AuthPage.module.css";
import { getErrorMessage } from "@/lib/api";
import { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { useAuth } from "@/hooks/useAuth";
import { workspacePathForRole } from "./workspacePath";
import toast from "react-hot-toast";
import { Eye, EyeOff } from "lucide-react";
export default function LoginPage() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const { user, loading, login, logout } = useAuth();
  const router = useRouter();
  const workspace = user ? workspacePathForRole(user.role) : null;
  // The form is rendered during the session check, but submit remains disabled.
  // Only a profile approved by /auth/me can trigger workspace navigation.
  const busy = loading || submitting || Boolean(workspace);
  useEffect(() => {
    if (!loading && workspace) router.replace(workspace);
  }, [workspace, loading, router]);
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading || submitting || user) return;
    setSubmitting(true);
    try {
      await login(email, password);
      setPassword("");
      toast.success("Welcome!");
      // The verified profile triggers one direct redirect in the effect.
    } catch (err) {
      toast.error(getErrorMessage(err, "Login failed"));
    } finally {
      setSubmitting(false);
    }
  };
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
          <form onSubmit={handleSubmit} className="space-y-5" aria-busy={busy}>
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
                disabled={submitting || Boolean(user)}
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
                  disabled={submitting || Boolean(user)}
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
            <button type="submit" disabled={busy || Boolean(user)} className="btn-primary w-full py-3">
              {loading ? "Checking session…" : workspace ? "Opening workspace…" : submitting ? "Signing in..." : "Sign In"}
            </button>
            {user && !workspace && !loading && (
              <div role="alert" className="text-center text-sm">
                This account does not have a web workspace.
                <button type="button" onClick={() => void logout()} className="btn-ghost block w-full mt-2">Sign out</button>
              </div>
            )}
            <Link href="/forgot-password" className={`block text-center ${styles.link}`}>Forgot password?</Link>
          </form>
        </div>
      </div>
      {/* Bottom-center branding */}
      <p className={styles.loginFooter}>A product of Zentara Labs Pvt Ltd</p>
    </div>
  );
}
