import { env } from "../../config/env";
import { randomUUID, randomBytes, createHash } from "crypto";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import type { UserRole } from "@prisma/client";
import { getEntitlements, type Entitlements } from "../subscriptions/subscription.policy";
import { AuthenticationError } from "../../errors/AuthenticationError";
import { BusinessRuleError } from "../../errors/BusinessRuleError";
import { NotFoundError } from "../../errors/NotFoundError";
import logger from "../../utils/logger";
import { ACCESS_TOKEN_EXPIRY, REFRESH_CLEANUP_MS, REFRESH_GRACE_MS, REFRESH_TOKEN_MS } from "./auth.config";
import { AccountLockedError } from "./auth.errors";
import * as accounts from "./auth.repository";
import { isStaffRole } from "./staffEmailActions";
import type { ChangePasswordInput, LoginInput } from "./auth.validation";

const MAX_LOGIN_ATTEMPTS = 5;
const LOCKOUT_DURATION_MS = 15 * 60 * 1000;
const DUMMY_PASSWORD_HASH = bcrypt.hashSync("timing-attack-mitigation-dummy", 10);

export interface AuthPayload {
  userId: string;
  email: string;
  role: UserRole;
  schoolId: string | null;
  jti?: string;
  sessionVersion?: number;
  emailVerified?: boolean;
  subscriptionAccess?: Entitlements;
  parentPasswordPending?: boolean;
  exp?: number;
  iat?: number;
}

type SessionUser = { id: string; email: string; role: UserRole; schoolId: string | null; sessionVersion: number; emailVerifiedAt: Date | null };

export function isRetiredLoginRole(role: UserRole): boolean {
  return role === "STUDENT" || role === "PARENT";
}

function hashToken(raw: string): string {
  return createHash("sha256").update(raw).digest("hex");
}

async function issueSession(user: SessionUser) {
  const profile = {
    id: user.id, email: user.email, role: user.role, schoolId: user.schoolId || null,
    ...(isStaffRole(user.role) ? { emailVerified: !!user.emailVerifiedAt } : {}),
  };
  const token = jwt.sign({
    jti: randomUUID(), sessionVersion: user.sessionVersion, userId: user.id,
    email: profile.email, role: profile.role, schoolId: profile.schoolId,
  }, env.JWT_SECRET, { expiresIn: ACCESS_TOKEN_EXPIRY, algorithm: "HS256" });

  const refreshToken = randomBytes(48).toString("base64url");
  await accounts.createRefreshToken(
    user.id, user.sessionVersion, hashToken(refreshToken), new Date(Date.now() + REFRESH_TOKEN_MS),
  );
  return { token, refreshToken, user: profile };
}

async function recordFailedAttempt(email: string) {
  const record = await accounts.incrementLoginAttempts(email);
  if (record.attempts >= MAX_LOGIN_ATTEMPTS) {
    await accounts.lockLogin(email, new Date(Date.now() + LOCKOUT_DURATION_MS));
  }
}

async function findUserForLogin(email: string) {
  const exact = await accounts.findUserByEmail(email);
  if (exact) return exact;

  // Older accounts can have capital letters. Only accept an unambiguous match.
  const loose = await accounts.findCaseInsensitiveUsers(email);
  if (loose.length > 1) logger.warn({ email }, "Login: several accounts differ only by email case; refusing to guess");
  return loose.length === 1 ? loose[0] : null;
}

export async function login({ email, password }: LoginInput) {
  const attempt = await accounts.findLoginAttempt(email);
  if (attempt?.lockedUntil) {
    if (attempt.lockedUntil > new Date()) {
      throw new AccountLockedError("Account temporarily locked due to too many failed attempts. Try again later.");
    }
    await accounts.clearLoginAttempts(email);
  }

  const user = await findUserForLogin(email);
  if (!user || !user.isActive || user.staffPasswordSetupPending || user.school?.isActive === false || (isRetiredLoginRole(user.role) && !(user.role === "PARENT" && user.parentPortalEnabled))) {
    // Match the password-check cost and count failures for unknown and inactive accounts.
    await bcrypt.compare(password, DUMMY_PASSWORD_HASH);
    await recordFailedAttempt(email);
    logger.warn({ email, reason: user ? "deactivated" : "no_account" }, "Login rejected");
    throw new AuthenticationError("Invalid email or password");
  }

  if (!await bcrypt.compare(password, user.password)) {
    await recordFailedAttempt(email);
    logger.warn({ email, reason: "wrong_password" }, "Login rejected");
    throw new AuthenticationError("Invalid email or password");
  }

  await accounts.clearLoginAttempts(email);
  return issueSession(user);
}

export async function refresh(raw: string) {
  const tokenHash = hashToken(raw);
  const stored = await accounts.findRefreshToken(tokenHash);

  if (!stored || stored.expiresAt <= new Date()) {
    if (stored) await accounts.deleteRefreshToken(tokenHash);
    throw new AuthenticationError("Invalid or expired refresh token");
  }
  if (stored.rotatedAt && Date.now() - stored.rotatedAt.getTime() > REFRESH_GRACE_MS) {
    throw new AuthenticationError("Invalid or expired refresh token");
  }

  const user = await accounts.findRefreshUser(stored.userId);
  if (!user || !user.isActive || user.staffPasswordSetupPending || user.school?.isActive === false || (isRetiredLoginRole(user.role) && !(user.role === "PARENT" && user.parentPortalEnabled))) {
    await accounts.deleteUserRefreshTokens(stored.userId);
    throw new AuthenticationError("Account has been deactivated");
  }
  if (stored.sessionVersion !== user.sessionVersion) {
    await accounts.deleteRefreshToken(tokenHash);
    throw new AuthenticationError("Invalid or expired refresh token");
  }

  // Retain the timestamp of the first rotation when requests overlap.
  await accounts.markRefreshTokenRotated(tokenHash, new Date());
  return issueSession(user);
}

export async function authenticateAccessToken(token: string): Promise<AuthPayload> {
  let payload: AuthPayload;
  try {
    payload = jwt.verify(token, env.JWT_SECRET, { algorithms: ["HS256"] }) as AuthPayload;
  } catch {
    throw new AuthenticationError("Invalid or expired token");
  }

  // Re-read the account on each request so permission and revocation changes take effect.
  const account = await accounts.findSessionAccount(payload.userId);
  if (!account?.isActive || account.staffPasswordSetupPending || (isRetiredLoginRole(account.role) && !(account.role === "PARENT" && account.parentPortalEnabled))) {
    throw new AuthenticationError("Account has been deactivated");
  }
  if (
    (payload.sessionVersion ?? 0) !== account.sessionVersion ||
    payload.role !== account.role ||
    payload.schoolId !== account.schoolId
  ) {
    throw new AuthenticationError("Session is no longer valid");
  }

  // Honor legacy revocations recorded before access tokens carried a session version.
  if (payload.sessionVersion === undefined && payload.jti && await accounts.findLegacyRevocation(payload.jti)) {
    throw new AuthenticationError("Token has been revoked");
  }
  return { ...payload, email: account.email, sessionVersion: account.sessionVersion, emailVerified: !!account.emailVerifiedAt, parentPasswordPending: account.role === "PARENT" && account.needsManualPasswordSetup, subscriptionAccess: account.schoolId ? getEntitlements(account.school?.subscription ?? null) : undefined };
}

export async function getProfile(userId: string) {
  const user = await accounts.findProfile(userId);
  if (!user) throw new NotFoundError("User not found");
  const { emailVerifiedAt, ...profile } = user;
  return isStaffRole(user.role) ? { ...profile, emailVerified: !!emailVerifiedAt } : profile;
}

export async function changePassword(userId: string, { currentPassword, newPassword }: ChangePasswordInput) {
  const user = await accounts.findPassword(userId);
  if (!user) throw new NotFoundError("User not found");
  if (!await bcrypt.compare(currentPassword, user.password)) throw new AuthenticationError("Current password is incorrect");
  if(user.role==="PARENT"&&(newPassword.length<10||newPassword===currentPassword))throw new BusinessRuleError("Use a new password of at least 10 characters.");

  const hashed = await bcrypt.hash(newPassword, 10);
  if (!await accounts.updatePassword(userId, user.password, hashed)) {
    throw new AuthenticationError("Current password has changed. Sign in again.");
  }
}

export function logout(userId: string, sessionVersion: number) {
  return accounts.revokeSessionVersion(userId, sessionVersion);
}

export async function cleanupExpiredAuthRecords() {
  const now = new Date();
  await accounts.deleteExpiredRevocations(now);
  await accounts.deleteExpiredRefreshTokens(now);
  await accounts.deleteRotatedRefreshTokens(new Date(Date.now() - REFRESH_CLEANUP_MS));
  await accounts.deleteOldLoginAttempts(new Date(Date.now() - 60 * 60 * 1000));
  await accounts.deleteExpiredStaffEmailActions(now);
}
