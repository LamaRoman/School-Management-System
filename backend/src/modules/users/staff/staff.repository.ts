import prisma from "../../../utils/prisma";

const staffFields = { id: true, email: true, role: true, isActive: true } as const;

function scopedStaff(schoolId: string, id: string) {
  return { id, schoolId, role: "ACCOUNTANT" } as const;
}

export function list(schoolId: string) {
  return prisma.user.findMany({
    where: { schoolId, role: "ACCOUNTANT" },
    select: { ...staffFields, createdAt: true },
    orderBy: { createdAt: "asc" },
  });
}

export function findUserByEmail(email: string) {
  return prisma.user.findUnique({ where: { email }, select: { id: true } });
}

export function create(schoolId: string, email: string, passwordHash: string) {
  return prisma.user.create({
    data: { email, password: passwordHash, role: "ACCOUNTANT", schoolId, isActive: true },
    select: staffFields,
  });
}

export function find(schoolId: string, id: string) {
  return prisma.user.findUnique({ where: scopedStaff(schoolId, id), select: staffFields });
}

export function setActive(schoolId: string, id: string, isActive: boolean) {
  return prisma.user.update({ where: scopedStaff(schoolId, id), data: { isActive }, select: staffFields });
}

export function updatePassword(schoolId: string, id: string, passwordHash: string) {
  return prisma.user.update({
    where: scopedStaff(schoolId, id),
    data: { password: passwordHash },
    select: { id: true },
  });
}
