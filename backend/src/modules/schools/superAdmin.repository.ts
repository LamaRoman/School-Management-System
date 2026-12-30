import type { Prisma } from "@prisma/client";
import { ConflictError } from "../../errors/ConflictError";
import { NotFoundError } from "../../errors/NotFoundError";
import prisma from "../../utils/prisma";

const schoolCounts = { _count: { select: { users: true, academicYears: true, teachers: true } } } as const;
const adminFields = { id: true, email: true, role: true } as const;

export function listSchools() {
  return prisma.school.findMany({ orderBy: { createdAt: "desc" }, include: schoolCounts });
}

export function findSchool(id: string) {
  return prisma.school.findUnique({ where: { id }, include: schoolCounts });
}

export function countStudents(schoolId: string) {
  return prisma.student.count({ where: { section: { grade: { academicYear: { schoolId } } }, isActive: true } });
}

export function findUserByEmail(email: string) {
  return prisma.user.findFirst({ where: { email: { equals: email, mode: "insensitive" } }, select: { id: true } });
}

function createAdmin(db: Prisma.TransactionClient, schoolId: string, email: string, password: string) {
  return db.user.create({
    data: { schoolId, email, password, role: "ADMIN" },
    select: adminFields,
  });
}

export function createSchool(
  data: Prisma.SchoolCreateInput,
  adminEmail: string,
  passwordHash: string,
) {
  return prisma.$transaction(async tx => {
    const school = await tx.school.create({ data });
    const admin = await createAdmin(tx, school.id, adminEmail, passwordHash);
    await tx.reportCardSettings.create({ data: { schoolId: school.id, design: "MODERN_ACADEMIC" } });
    await tx.schoolSubscription.create({ data: { schoolId: school.id } });
    return { school, admin };
  });
}

export function findSchoolCode(id: string) {
  return prisma.school.findUnique({ where: { id }, select: { code: true } });
}

export function updateSchool(id: string, data: Prisma.SchoolUpdateInput) {
  return prisma.school.update({ where: { id, deleteAfter: null }, data });
}

export function updateSchoolAccess(schoolId: string, isActive: boolean) {
  return prisma.$transaction(async tx => {
    // Serialize access changes with scheduling and purging school deletions.
    await tx.$queryRaw`SELECT id FROM schools WHERE id = ${schoolId} FOR UPDATE`;
    const select = { isActive: true, deleteAfter: true } as const;
    const school = await tx.school.findUnique({ where: { id: schoolId }, select });
    if (!school) throw new NotFoundError("School not found");
    if (school.deleteAfter) throw new ConflictError("School access cannot change after deletion is scheduled.");
    if (school.isActive === isActive) return school;

    const updated = await tx.school.update({ where: { id: schoolId }, data: { isActive }, select });
    if (!isActive) {
      // Keep individual account status so reactivation cannot re-enable a disabled user.
      await tx.user.updateMany({ where: { schoolId }, data: { sessionVersion: { increment: 1 } } });
      await tx.refreshToken.deleteMany({ where: { user: { schoolId } } });
    }
    return updated;
  });
}

export async function listAdmins(schoolId: string) {
  const admins = await prisma.user.findMany({
    where: { schoolId, role: "ADMIN" },
    select: { ...adminFields, isActive: true, createdAt: true, needsManualPasswordSetup: true },
    orderBy: { createdAt: "asc" },
  });
  return admins.map(({ needsManualPasswordSetup, ...admin }) => needsManualPasswordSetup
    ? { ...admin, needsManualPasswordSetup }
    : admin);
}

export function resetAdminPassword(schoolId: string, userId: string, password: string) {
  return prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM schools WHERE id = ${schoolId} FOR UPDATE`;
    const account = await tx.user.findFirst({
      where: { id: userId, schoolId, role: "ADMIN", school: { deleteAfter: null } },
      select: { email: true, isActive: true, needsManualPasswordSetup: true },
    });
    if (!account) throw new NotFoundError("School admin not found.");
    await tx.user.update({
      where: { id: userId, schoolId, role: "ADMIN" },
      data: {
        password, isActive: account.isActive || account.needsManualPasswordSetup,
        needsManualPasswordSetup: false, sessionVersion: { increment: 1 },
      },
    });
    await tx.refreshToken.deleteMany({ where: { userId } });
    await tx.loginAttempt.deleteMany({ where: { email: { equals: account.email, mode: "insensitive" } } });
  });
}

export function findActiveSchool(id: string) {
  return prisma.school.findUnique({ where: { id, isActive: true, deleteAfter: null }, select: { id: true } });
}

export function addAdmin(schoolId: string, email: string, passwordHash: string) {
  return createAdmin(prisma, schoolId, email, passwordHash);
}

export async function stats() {
  const [totalSchools, activeSchools, totalUsers, totalStudents] = await Promise.all([
    prisma.school.count(),
    prisma.school.count({ where: { isActive: true } }),
    prisma.user.count({ where: { role: { not: "SUPER_ADMIN" } } }),
    prisma.student.count({ where: { isActive: true } }),
  ]);
  return { totalSchools, activeSchools, totalUsers, totalStudents };
}
