import { Prisma } from "@prisma/client";
import prisma from "../../../utils/prisma";
import type { UpdateTeacher } from "./teacher.validation";

const teacherListInclude = {
  assignments: {
    include: {
      section: { include: { grade: { select: { name: true } } } },
      subject: { select: { name: true } },
    },
  },
  user: { select: { id: true, email: true, isActive: true } },
} as const;

type TeacherAccount = { email: string; password: string; isActive: boolean };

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
    include: { user: { select: { id: true, email: true } } },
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
  userUpdate: { email?: string; isActive?: boolean },
) {
  return prisma.$transaction(async tx => {
    if (linkedUserId && Object.keys(userUpdate).length > 0) {
      await tx.user.update({ where: { id: linkedUserId }, data: userUpdate });
    }
    return tx.teacher.update({ where: { id, schoolId }, data: profile, include: teacherListInclude });
  });
}

export function updatePassword(userId: string, password: string) {
  return prisma.user.update({ where: { id: userId }, data: { password }, select: { id: true } });
}

export function provisionAccount(schoolId: string, id: string, account: TeacherAccount, syncEmail: boolean) {
  return prisma.$transaction(async tx => {
    await createAccount(tx, schoolId, id, account);
    if (syncEmail) await tx.teacher.update({ where: { id, schoolId }, data: { email: account.email } });
  });
}

export function isUniqueConstraintError(error: unknown) {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
}

export function deactivate(schoolId: string, id: string, linkedUser?: { id: string; email: string }) {
  return prisma.$transaction(async tx => {
    await tx.teacher.update({ where: { id, schoolId }, data: { isActive: false } });
    if (linkedUser) {
      await tx.user.update({ where: { id: linkedUser.id }, data: { isActive: false, email: linkedUser.email } });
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
