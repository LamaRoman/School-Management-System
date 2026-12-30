import prisma from "../../utils/prisma";
import type { SchoolSubscription, UserRole } from "@prisma/client";

const loginUserInclude = { school: { select: { isActive: true } } } as const;

export function findUserByEmail(email: string) {
  return prisma.user.findUnique({ where: { email }, include: loginUserInclude });
}

export function findCaseInsensitiveUsers(email: string) {
  return prisma.user.findMany({
    where: { email: { equals: email, mode: "insensitive" } },
    take: 2,
    include: loginUserInclude,
  });
}

export function findLoginAttempt(email: string) {
  return prisma.loginAttempt.findUnique({ where: { email } });
}

export function clearLoginAttempts(email: string) {
  return prisma.loginAttempt.deleteMany({ where: { email } });
}

export function incrementLoginAttempts(email: string) {
  return prisma.loginAttempt.upsert({
    where: { email },
    create: { email, attempts: 1 },
    update: { attempts: { increment: 1 } },
  });
}

export function lockLogin(email: string, lockedUntil: Date) {
  return prisma.loginAttempt.update({ where: { email }, data: { lockedUntil } });
}

export function createRefreshToken(userId: string, sessionVersion: number, tokenHash: string, expiresAt: Date) {
  return prisma.refreshToken.create({ data: { userId, sessionVersion, tokenHash, expiresAt } });
}

export function findRefreshToken(tokenHash: string) {
  return prisma.refreshToken.findUnique({ where: { tokenHash } });
}

export function deleteRefreshToken(tokenHash: string) {
  return prisma.refreshToken.deleteMany({ where: { tokenHash } });
}

export function deleteUserRefreshTokens(userId: string) {
  return prisma.refreshToken.deleteMany({ where: { userId } });
}

export function markRefreshTokenRotated(tokenHash: string, rotatedAt: Date) {
  return prisma.refreshToken.updateMany({ where: { tokenHash, rotatedAt: null }, data: { rotatedAt } });
}

export function findRefreshUser(id: string) {
  return prisma.user.findUnique({
    where: { id },
    select: {
      id: true, email: true, role: true, schoolId: true, isActive: true, sessionVersion: true, emailVerifiedAt: true,
      staffPasswordSetupPending: true, parentPortalEnabled: true,
      school: { select: { isActive: true } },
    },
  });
}

// A single SQL round-trip keeps session revalidation and subscription checks on
// every request without a second per-request query for the school or entitlement.
// The query is fully parameterized and preserves the prior active school check.
export async function findSessionAccount(id: string) {
  type SessionRow = { isActive: boolean; role: UserRole; schoolId: string | null; email: string; sessionVersion: number; emailVerifiedAt: Date | null; staffPasswordSetupPending: boolean; parentPortalEnabled: boolean; needsManualPasswordSetup: boolean; subscription: Record<string, unknown> | null };
  const rows = await prisma.$queryRaw<SessionRow[]>`SELECT u.is_active AS "isActive", u.role, u.school_id AS "schoolId", u.email, u.session_version AS "sessionVersion", u.email_verified_at AS "emailVerifiedAt", u.staff_password_setup_pending AS "staffPasswordSetupPending", u.parent_portal_enabled AS "parentPortalEnabled", u.needs_manual_password_setup AS "needsManualPasswordSetup", CASE WHEN sub.school_id IS NULL THEN NULL ELSE to_jsonb(sub) END AS subscription
    FROM "public"."users" u
    LEFT JOIN "public"."schools" s ON s.id = u.school_id
    LEFT JOIN "public"."school_subscriptions" sub ON sub.school_id = u.school_id
    WHERE u.id = ${id} AND (u.school_id IS NULL OR s.is_active = true) LIMIT 1`;
  if (!rows[0]) return null;
  const { subscription: raw, ...account } = rows[0];
  let subscription: SchoolSubscription | null = null;
  if (raw) {
    const dates = ['periodStart','periodEnd','trialStart','trialEnd','nextPeriodStart','nextPeriodEnd','createdAt','updatedAt'];
    const object = Object.fromEntries(Object.entries(raw).map(([key,value]) => [key.replace(/_([a-z])/g,(_,c:string)=>c.toUpperCase()),value]));
    // PostgreSQL timestamp without time zone represents UTC in Prisma. Ensure
    // the JSON strings are parsed as UTC even when the server is in Nepal TZ.
    for (const k of dates) if (typeof object[k] === 'string') object[k] = new Date(object[k] + 'Z');
    subscription = object as unknown as SchoolSubscription;
  }
  return { ...account, school: account.schoolId ? { subscription } : null };
}

export function findLegacyRevocation(jti: string) {
  return prisma.tokenBlocklist.findUnique({ where: { jti } });
}

export function findProfile(id: string) {
  return prisma.user.findUnique({
    where: { id },
    select: { id: true, email: true, role: true, schoolId: true, emailVerifiedAt: true, needsManualPasswordSetup: true, teacher: { select: { id: true, name: true } } },
  });
}

export function findPassword(id: string) {
  return prisma.user.findUnique({ where: { id }, select: { password: true, role:true } });
}

export function updatePassword(id: string, previousPassword: string, password: string) {
  return prisma.$transaction(async tx => {
    const current = await tx.user.findUnique({ where: { id }, select: { role:true } });
    const parent = current?.role === "PARENT";
    const result = await tx.user.updateMany({ where: { id, password: previousPassword }, data: { password, needsManualPasswordSetup: false, ...(parent ? { sessionVersion: { increment: 1 } } : {}) } });
    if (result.count && parent) await tx.refreshToken.deleteMany({where:{userId:id}});
    if (result.count) await tx.staffEmailAction.deleteMany({ where: { userId: id, kind: "RESET_PASSWORD" } });
    return result.count > 0;
  });
}

export async function revokeSessionVersion(userId: string, sessionVersion: number) {
  await prisma.$transaction(async tx => {
    const revoked = await tx.user.updateMany({
      where: { id: userId, sessionVersion },
      data: { sessionVersion: { increment: 1 } },
    });
    if (revoked.count) await tx.refreshToken.deleteMany({ where: { userId, sessionVersion } });
  });
}

export function clearAfterAdminPasswordReset(userId: string, email: string) {
  return prisma.$transaction([
    prisma.loginAttempt.deleteMany({ where: { email: { equals: email, mode: "insensitive" } } }),
    prisma.refreshToken.deleteMany({ where: { userId } }),
  ]);
}

export function deleteExpiredRevocations(now: Date) {
  return prisma.tokenBlocklist.deleteMany({ where: { expiresAt: { lt: now } } });
}

export function deleteExpiredRefreshTokens(now: Date) {
  return prisma.refreshToken.deleteMany({ where: { expiresAt: { lt: now } } });
}

export function deleteRotatedRefreshTokens(cutoff: Date) {
  return prisma.refreshToken.deleteMany({ where: { rotatedAt: { lt: cutoff } } });
}

export function deleteOldLoginAttempts(cutoff: Date) {
  return prisma.loginAttempt.deleteMany({ where: { updatedAt: { lt: cutoff } } });
}

export function deleteExpiredStaffEmailActions(now: Date) {
  return prisma.staffEmailAction.deleteMany({ where: { expiresAt: { lte: now } } });
}
