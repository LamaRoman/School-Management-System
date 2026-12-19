import prisma from "../../utils/prisma";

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
      id: true, email: true, role: true, schoolId: true, isActive: true, sessionVersion: true,
      school: { select: { isActive: true } },
    },
  });
}

export function findSessionAccount(id: string) {
  return prisma.user.findUnique({
    where: { id, OR: [{ schoolId: null }, { school: { isActive: true } }] },
    select: { isActive: true, role: true, schoolId: true, email: true, sessionVersion: true },
  });
}

export function findLegacyRevocation(jti: string) {
  return prisma.tokenBlocklist.findUnique({ where: { jti } });
}

export function findProfile(id: string) {
  return prisma.user.findUnique({
    where: { id },
    select: { id: true, email: true, role: true, schoolId: true, teacher: { select: { id: true, name: true } } },
  });
}

export function findPassword(id: string) {
  return prisma.user.findUnique({ where: { id }, select: { password: true } });
}

export function updatePassword(id: string, password: string) {
  return prisma.user.update({ where: { id }, data: { password }, select: { id: true } });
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
