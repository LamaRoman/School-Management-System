import { Prisma } from "@prisma/client";
import prisma from "../../../utils/prisma";
import type { UpdateTeacher } from "./teacher.validation";

const teacherAccountFields = { id: true, email: true, isActive: true, staffPasswordSetupPending: true } as const;

const teacherListInclude = {
  assignments: {
    include: {
      section: { include: { grade: { select: { name: true } } } },
      subject: { select: { name: true } },
    },
  },
  user: { select: teacherAccountFields },
} as const;

type TeacherAccount = { email: string; password: string; isActive: boolean; staffPasswordSetupPending: boolean };

export function list(schoolId: string, includeDeactivated: boolean) {
  return prisma.teacher.findMany({
    where: { schoolId, isActive: includeDeactivated ? undefined : true },
    orderBy: { name: "asc" },
    include: teacherListInclude,
  });
}

export function find(schoolId: string, id: string) {
  return prisma.teacher.findUniqueOrThrow({ where: { id, schoolId }, include: teacherListInclude });
}

export function findWithAccount(schoolId: string, id: string) {
  return prisma.teacher.findUniqueOrThrow({
    where: { id, schoolId },
    include: { user: { select: teacherAccountFields } },
  });
}

export function findActiveByEmail(schoolId: string, email: string, excludeId?: string) {
  return prisma.teacher.findFirst({
    where: { schoolId, email, isActive: true, id: excludeId ? { not: excludeId } : undefined },
    select: { name: true },
  });
}

export function findUserByEmail(email: string) {
  return prisma.user.findUnique({ where: { email }, select: { id: true } });
}

function createAccount(tx: Prisma.TransactionClient, schoolId: string, teacherId: string, account: TeacherAccount) {
  return tx.user.create({ data: { ...account, role: "TEACHER", teacherId, schoolId } });
}

export function create(schoolId: string, profile: { name: string; nameNp: string | null; phone: string | null }, account: TeacherAccount) {
  return prisma.$transaction(async tx => {
    const teacher = await tx.teacher.create({ data: { ...profile, schoolId, email: account.email } });
    await createAccount(tx, schoolId, teacher.id, account);
    return teacher;
  });
}

export function update(
  schoolId: string,
  id: string,
  profile: UpdateTeacher,
  linkedUserId: string | undefined,
  userUpdate: { email?: string; isActive?: boolean; emailVerifiedAt?: null },
) {
  return prisma.$transaction(async tx => {
    if (linkedUserId && Object.keys(userUpdate).length > 0) {
      const revoke = userUpdate.emailVerifiedAt === null || userUpdate.isActive === false;
      await tx.user.update({
        where: { id: linkedUserId },
        data: { ...userUpdate, ...(revoke ? { sessionVersion: { increment: 1 } } : {}) },
      });
      if (revoke) {
        await tx.refreshToken.deleteMany({ where: { userId: linkedUserId } });
        await tx.staffEmailAction.deleteMany({ where: { userId: linkedUserId } });
      }
    }
    return tx.teacher.update({ where: { id, schoolId }, data: profile, include: teacherListInclude });
  });
}

export function updatePassword(userId: string, password: string) {
  return prisma.user.update({
    where: { id: userId, staffPasswordSetupPending: false },
    data: { password, sessionVersion: { increment: 1 } },
    select: { id: true },
  });
}

export function provisionAccount(schoolId: string, id: string, account: TeacherAccount, syncEmail: boolean) {
  return prisma.$transaction(async tx => {
    const user = await createAccount(tx, schoolId, id, account);
    if (syncEmail) await tx.teacher.update({ where: { id, schoolId }, data: { email: account.email } });
    return user.id;
  });
}

export function isUniqueConstraintError(error: unknown) {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
}

export function deactivate(schoolId: string, id: string, linkedUser?: { id: string; email: string }) {
  return prisma.$transaction(async tx => {
    await tx.teacher.update({ where: { id, schoolId }, data: { isActive: false } });
    if (linkedUser) {
      await tx.user.update({
        where: { id: linkedUser.id },
        data: { isActive: false, email: linkedUser.email, emailVerifiedAt: null, sessionVersion: { increment: 1 } },
      });
      await tx.refreshToken.deleteMany({ where: { userId: linkedUser.id } });
      await tx.staffEmailAction.deleteMany({ where: { userId: linkedUser.id } });
    }
  });
}

export function findForDeletion(schoolId: string, id: string) {
  return prisma.teacher.findUniqueOrThrow({
    where: { id, schoolId },
    select: { id: true, name: true, isActive: true, user: { select: { id: true, isActive: true } } },
  });
}

export function remove(schoolId: string, id: string, activeUserId?: string) {
  return prisma.$transaction(async tx => {
    if (activeUserId) await tx.user.update({ where: { id: activeUserId }, data: { isActive: false } });
    // Keep the disabled account so its authored content is retained.
    await tx.teacher.delete({ where: { id, schoolId } });
  });
}
