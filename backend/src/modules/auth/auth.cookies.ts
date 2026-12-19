import type { CookieOptions, Response } from "express";
import { ACCESS_COOKIE_MS, REFRESH_TOKEN_MS } from "./auth.config";

function accessCookieOptions(): CookieOptions {
  const sameSite = (process.env.COOKIE_SAME_SITE as "lax" | "strict" | "none") || "lax";
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production" || sameSite === "none",
    sameSite,
    domain: process.env.COOKIE_DOMAIN || undefined,
    path: "/",
    maxAge: ACCESS_COOKIE_MS,
  };
}

function refreshCookieOptions(): CookieOptions {
  const sameSite = (process.env.COOKIE_SAME_SITE as "lax" | "strict" | "none") || "lax";
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production" || sameSite === "none",
    sameSite,
    domain: process.env.COOKIE_DOMAIN || undefined,
    path: "/auth", // only sent to /auth endpoints — not every API call
    maxAge: REFRESH_TOKEN_MS,
  };
}

function clearCookieOptions(path: string): CookieOptions {
  const sameSite = (process.env.COOKIE_SAME_SITE as "lax" | "strict" | "none") || "lax";
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production" || sameSite === "none",
    sameSite,
    domain: process.env.COOKIE_DOMAIN || undefined,
    path,
  };
}

// Clears the access cookie at "/" using both the configured options and a
// minimal { path: "/" } fallback. The fallback covers users with stale
// cookies set by an earlier deployment that used different cookie options.
export function clearAccessCookie(res: Response): void {
  res.clearCookie("zs_access_token", { path: "/" });
  res.clearCookie("zs_access_token", clearCookieOptions("/"));
}

// Clears the refresh cookie at "/auth" using both the configured options
// and a minimal { path: "/auth" } fallback (same rationale as above).
export function clearRefreshCookie(res: Response): void {
  res.clearCookie("refreshToken", { path: "/auth" });
  res.clearCookie("refreshToken", clearCookieOptions("/auth"));
}

export function setSessionCookies(res: Response, { token, refreshToken }: { token: string; refreshToken: string }) {
  res.cookie("zs_access_token", token, accessCookieOptions());
  res.cookie("refreshToken", refreshToken, refreshCookieOptions());
}
