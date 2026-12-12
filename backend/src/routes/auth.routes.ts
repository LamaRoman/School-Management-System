import { Router, CookieOptions } from "express";
import { randomUUID, randomBytes, createHash } from "crypto";
import bcrypt from "bcryptjs";
import jwt, { SignOptions } from "jsonwebtoken";
import { z } from "zod";
import prisma from "../utils/prisma";
import { authenticate, isRetiredLoginRole } from "../middleware/auth";
import { AppError } from "../middleware/errorHandler";
import logger from "../utils/logger";
import { emailField } from "../utils/email";

const router = Router();

const MAX_PASSWORD = 72;

// A real bcrypt hash used only to burn ~equal CPU on the "user not found" path
// so login response timing doesn't reveal whether an email exists (enumeration).
const DUMMY_PASSWORD_HASH = bcrypt.hashSync("timing-attack-mitigation-dummy", 10);

// ─── Token lifetimes ─────────────────────────────────────
// Access token is intentionally short — refresh token handles session continuity.
const ACCESS_TOKEN_EXPIRY = "15m";
const REFRESH_TOKEN_DAYS = parseInt(process.env.REFRESH_TOKEN_DAYS || "30", 10);
const REFRESH_TOKEN_MS = REFRESH_TOKEN_DAYS * 24 * 60 * 60 * 1000;

// ─── Account lockout constants ───────────────────────────
const MAX_LOGIN_ATTEMPTS = 5;
const LOCKOUT_DURATION_MS = 15 * 60 * 1000;

// ─── Cookie helpers ──────────────────────────────────────
function accessCookieOptions(): CookieOptions {
  const sameSite = (process.env.COOKIE_SAME_SITE as "lax" | "strict" | "none") || "lax";
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production" || sameSite === "none",
    sameSite,
    domain: process.env.COOKIE_DOMAIN || undefined,
    path: "/",
    maxAge: 15 * 60 * 1000, // 15 minutes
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
function clearAccessCookie(res: import("express").Response): void {
  res.clearCookie("zs_access_token", { path: "/" });
  res.clearCookie("zs_access_token", clearCookieOptions("/"));
}

// Clears the refresh cookie at "/auth" using both the configured options
// and a minimal { path: "/auth" } fallback (same rationale as above).
function clearRefreshCookie(res: import("express").Response): void {
  res.clearCookie("refreshToken", { path: "/auth" });
  res.clearCookie("refreshToken", clearCookieOptions("/auth"));
}

// ─── Refresh token helpers ───────────────────────────────
function hashToken(raw: string): string {
  return createHash("sha256").update(raw).digest("hex");
}

// How long an already-rotated refresh token keeps working. A mobile client on a weak
// connection can have its refresh succeed server-side but lose the response; without
// this it would retry with the dead token and be signed out for good. Short on purpose:
// a replay after this window is rejected exactly as before.
export const REFRESH_GRACE_MS = 30_000;

async function createRefreshToken(userId: string, sessionVersion: number): Promise<string> {
  const raw = randomBytes(48).toString("base64url"); // 48 bytes = 64 chars
  const tokenHash = hashToken(raw);
  await prisma.refreshToken.create({
    data: {
      tokenHash,
      userId,
      sessionVersion,
      expiresAt: new Date(Date.now() + REFRESH_TOKEN_MS),
    },
  });
  return raw;
}

function signAccessToken(user: { id: string; email: string; role: string; schoolId: string | null; sessionVersion: number }): string {
  return jwt.sign(
    {
      jti: randomUUID(),
      sessionVersion: user.sessionVersion,
      userId: user.id,
      email: user.email,
      role: user.role,
      schoolId: user.schoolId || null,
    },
    process.env.JWT_SECRET!,
    { expiresIn: ACCESS_TOKEN_EXPIRY as SignOptions["expiresIn"], algorithm: "HS256" }
  );
}

// ─── Lockout helper ──────────────────────────────────────
async function recordFailedAttempt(email: string): Promise<void> {
  const record = await prisma.loginAttempt.upsert({
    where: { email },
    create: { email, attempts: 1 },
    update: { attempts: { increment: 1 } },
  });
  if (record.attempts >= MAX_LOGIN_ATTEMPTS) {
    await prisma.loginAttempt.update({
      where: { email },
      data: { lockedUntil: new Date(Date.now() + LOCKOUT_DURATION_MS) },
    });
  }
}

const loginSchema = z.object({
  email: emailField(),
  password: z.string().min(1, "Password is required").max(MAX_PASSWORD),
});

/**
 * `email` arrives already lower-cased. New accounts are stored lower-case, but older ones may
 * have a capital in them (an admin typed it that way), so fall back to a case-insensitive match
 * — and only when it is unambiguous: if two accounts differ only by case we refuse to guess
 * which one is meant.
 */
async function findUserForLogin(email: string) {
  const include = { school: { select: { isActive: true } } } as const;
  const exact = await prisma.user.findUnique({ where: { email }, include });
  if (exact) return exact;
  const loose = await prisma.user.findMany({ where: { email: { equals: email, mode: "insensitive" } }, take: 2, include });
  if (loose.length > 1) logger.warn({ email }, "Login: several accounts differ only by email case; refusing to guess");
  return loose.length === 1 ? loose[0] : null;
}

// ─── POST /api/auth/login ────────────────────────────────
router.post("/login", async (req, res) => {
  const { email, password } = loginSchema.parse(req.body);

  // Check lockout
  const attempt = await prisma.loginAttempt.findUnique({ where: { email } });
  if (attempt?.lockedUntil) {
    if (attempt.lockedUntil > new Date()) {
      throw new AppError(
        "Account temporarily locked due to too many failed attempts. Try again later.",
        429
      );
    }
    await prisma.loginAttempt.deleteMany({ where: { email } });
  }

  const user = await findUserForLogin(email);
  if (!user || !user.isActive || user.school?.isActive === false || isRetiredLoginRole(user.role)) {
    // Dummy compare so this path takes ~the same time as a real password check.
    await bcrypt.compare(password, DUMMY_PASSWORD_HASH);
    // Unknown emails are counted towards the lockout exactly like real ones, on
    // purpose: if only real accounts could lock, an attacker could probe six bad
    // passwords and read account existence off "locked" vs "invalid". The client
    // therefore learns nothing — the distinction is logged server-side instead,
    // which is where an admin asking "why can't this teacher sign in?" needs it.
    await recordFailedAttempt(email);
    logger.warn(
      { email, reason: user ? "deactivated" : "no_account" },
      "Login rejected"
    );
    throw new AppError("Invalid email or password", 401);
  }

  const validPassword = await bcrypt.compare(password, user.password);
  if (!validPassword) {
    await recordFailedAttempt(email);
    logger.warn({ email, reason: "wrong_password" }, "Login rejected");
    throw new AppError("Invalid email or password", 401);
  }

  // Success — clear failed attempts
  await prisma.loginAttempt.deleteMany({ where: { email } });

  // Issue tokens
  const accessToken = signAccessToken(user);
  const refreshToken = await createRefreshToken(user.id, user.sessionVersion);

  // Clear stale cookies from previous sessions (handles option mismatches
  // from earlier deployments).
  clearAccessCookie(res);
  clearRefreshCookie(res);

  // Set fresh cookies
  res.cookie("zs_access_token", accessToken, accessCookieOptions());
  res.cookie("refreshToken", refreshToken, refreshCookieOptions());

  res.json({
    data: {
      token: accessToken,
      refreshToken,
      user: {
        id: user.id,
        email: user.email,
        role: user.role,
        schoolId: user.schoolId || null,
      },
    },
  });
});

// ─── POST /api/auth/refresh ──────────────────────────────
// Accepts refresh token from HttpOnly cookie (web) or request body (mobile).
// Rotates the refresh token and keeps the old one for the retry grace period.
router.post("/refresh", async (req, res) => {
  const raw =
    (req as any).cookies?.refreshToken ||
    req.body?.refreshToken;

  if (!raw || typeof raw !== "string") {
    // No refresh token — clear any stale access token cookie so the browser
    // doesn't keep sending an expired JWT on every request.
    clearAccessCookie(res);
    throw new AppError("Refresh token required", 401);
  }

  const tokenHash = hashToken(raw);
  const stored = await prisma.refreshToken.findUnique({ where: { tokenHash } });

  if (!stored || stored.expiresAt <= new Date()) {
    if (stored) await prisma.refreshToken.deleteMany({ where: { tokenHash } });
    // Clear all cookies so stale tokens don't persist
    clearAccessCookie(res);
    clearRefreshCookie(res);
    throw new AppError("Invalid or expired refresh token", 401);
  }

  // Already rotated and past the grace window: a replay, reject it. (Within the
  // window it is treated as a retry and served a fresh pair below.)
  if (stored.rotatedAt && Date.now() - stored.rotatedAt.getTime() > REFRESH_GRACE_MS) {
    clearAccessCookie(res);
    clearRefreshCookie(res);
    throw new AppError("Invalid or expired refresh token", 401);
  }

  // Verify user is still active
  const user = await prisma.user.findUnique({
    where: { id: stored.userId },
    select: { id: true, email: true, role: true, schoolId: true, isActive: true, sessionVersion: true, school: { select: { isActive: true } } },
  });
  if (!user || !user.isActive || user.school?.isActive === false || isRetiredLoginRole(user.role)) {
    await prisma.refreshToken.deleteMany({ where: { userId: stored.userId } });
    clearAccessCookie(res);
    clearRefreshCookie(res);
    throw new AppError("Account has been deactivated", 401);
  }

  if (stored.sessionVersion !== user.sessionVersion) {
    await prisma.refreshToken.deleteMany({ where: { tokenHash } });
    clearAccessCookie(res);
    clearRefreshCookie(res);
    throw new AppError("Invalid or expired refresh token", 401);
  }

  // Rotate: keep the old row, marked, for the grace window (see REFRESH_GRACE_MS);
  // updateMany so a concurrent refresh does not throw "record not found".
  await prisma.refreshToken.updateMany({ where: { tokenHash, rotatedAt: null }, data: { rotatedAt: new Date() } });
  const newAccessToken = signAccessToken(user);
  const newRefreshToken = await createRefreshToken(user.id, user.sessionVersion);

  // Set cookies
  res.cookie("zs_access_token", newAccessToken, accessCookieOptions());
  res.cookie("refreshToken", newRefreshToken, refreshCookieOptions());

  res.json({
    data: {
      token: newAccessToken,
      refreshToken: newRefreshToken,
      user: {
        id: user.id,
        email: user.email,
        role: user.role,
        schoolId: user.schoolId || null,
      },
    },
  });
});

// ─── GET /api/auth/me ────────────────────────────────────
router.get("/me", authenticate, async (req, res) => {
  const user = await prisma.user.findUnique({
    where: { id: req.user!.userId },
    select: {
      id: true,
      email: true,
      role: true,
      schoolId: true,
      teacher: { select: { id: true, name: true } },
    },
  });
  if (!user) throw new AppError("User not found", 404);
  res.json({ data: user });
});

// ─── POST /api/auth/change-password ──────────────────────
router.post("/change-password", authenticate, async (req, res) => {
  const schema = z.object({
    currentPassword: z.string().min(1).max(MAX_PASSWORD),
    newPassword: z.string().min(6, "Password must be at least 6 characters").max(MAX_PASSWORD),
  });
  const { currentPassword, newPassword } = schema.parse(req.body);

  const user = await prisma.user.findUnique({ where: { id: req.user!.userId } });
  if (!user) throw new AppError("User not found", 404);

  const valid = await bcrypt.compare(currentPassword, user.password);
  if (!valid) throw new AppError("Current password is incorrect", 401);

  const hashed = await bcrypt.hash(newPassword, 10);
  await prisma.user.update({ where: { id: user.id }, data: { password: hashed } });

  res.json({ data: { message: "Password changed successfully" } });
});

// ─── POST /api/auth/logout ───────────────────────────────
// Signs the account out on all devices and clears both browser cookies.
router.post("/logout", authenticate, async (req, res) => {
  const { userId, sessionVersion = 0 } = req.user!;
  await prisma.$transaction(async (tx) => {
    const revoked = await tx.user.updateMany({
      where: { id: userId, sessionVersion },
      data: { sessionVersion: { increment: 1 } },
    });
    if (revoked.count) {
      await tx.refreshToken.deleteMany({ where: { userId, sessionVersion } });
    }
  });

  // Clear cookies (same dual-options pattern as login/refresh)
  clearAccessCookie(res);
  clearRefreshCookie(res);

  res.json({ data: { message: "Logged out" } });
});

export default router;