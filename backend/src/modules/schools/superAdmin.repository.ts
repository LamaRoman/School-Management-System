import type { Prisma } from "@prisma/client";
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
  return prisma.user.findUnique({ where: { email }, select: { id: true } });
}

function createAdmin(db: Prisma.TransactionClient, schoolId: string, email: string, password: string) {
  return db.user.create({ data: { schoolId, email, password, role: "ADMIN" }, select: adminFields });
}

export function createSchool(data: Prisma.SchoolCreateInput, adminEmail: string, passwordHash: string) {
  return prisma.$transaction(async tx => {
    const school = await tx.school.create({ data });
    const admin = await createAdmin(tx, school.id, adminEmail, passwordHash);
    await tx.reportCardSettings.create({ data: { schoolId: school.id } });
    return { school, admin };
  });
}

export function findSchoolCode(id: string) {
  return prisma.school.findUnique({ where: { id }, select: { code: true } });
}

export function updateSchool(id: string, data: Prisma.SchoolUpdateInput) {
  return prisma.school.update({ where: { id, deleteAfter: null }, data });
}

export function listAdmins(schoolId: string) {
  return prisma.user.findMany({
    where: { schoolId, role: "ADMIN" },
    select: { ...adminFields, isActive: true, createdAt: true },
    orderBy: { createdAt: "asc" },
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
