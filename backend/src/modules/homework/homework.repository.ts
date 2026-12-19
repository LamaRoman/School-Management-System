import type { Prisma } from "@prisma/client";
import prisma from "../../utils/prisma";
import type { HomeworkQuery, UpdateHomework } from "./homework.validation";

const homeworkDetails = {
  subject: { select: { id: true, name: true } },
  section: { include: { grade: { select: { name: true } } } },
  assignedBy: { select: { email: true } },
} as const;

function schoolScope(schoolId: string) {
  return { section: { grade: { academicYear: { schoolId } } } };
}

export function list(schoolId: string, filters: HomeworkQuery, assignedById?: string) {
  return prisma.homework.findMany({
    where: { ...filters, ...schoolScope(schoolId), isActive: true, assignedById },
    include: homeworkDetails,
    orderBy: { createdAt: "desc" },
  });
}

export function find(schoolId: string, id: string) {
  return prisma.homework.findUniqueOrThrow({ where: { id, ...schoolScope(schoolId) }, include: homeworkDetails });
}

export function findAuthor(schoolId: string, id: string) {
  return prisma.homework.findUniqueOrThrow({
    where: { id, ...schoolScope(schoolId) },
    select: { assignedById: true },
  });
}

export async function findTeacherId(userId: string) {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { teacherId: true } });
  return user?.teacherId ?? null;
}

export async function hasSubjectAssignment(teacherId: string, sectionId: string, subjectId: string) {
  return !!await prisma.teacherAssignment.findFirst({
    where: { teacherId, sectionId, subjectId },
    select: { id: true },
  });
}

export function create(data: Prisma.HomeworkUncheckedCreateInput) {
  return prisma.homework.create({ data, include: homeworkDetails });
}

export function update(schoolId: string, id: string, data: UpdateHomework) {
  return prisma.homework.update({ where: { id, ...schoolScope(schoolId) }, data, include: homeworkDetails });
}

export function deactivate(schoolId: string, id: string) {
  return prisma.homework.update({
    where: { id, ...schoolScope(schoolId) },
    data: { isActive: false },
    select: { id: true },
  });
}
