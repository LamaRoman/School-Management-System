import prisma from "../../../utils/prisma";
import type { CreateSection, UpdateSection } from "./section.validation";

function scopedSection(schoolId: string, id: string) {
  return { id, grade: { academicYear: { schoolId } } };
}

function scopedGrade(schoolId: string, id: string) {
  return { id, academicYear: { schoolId } };
}

export function list(schoolId: string, gradeId?: string) {
  return prisma.section.findMany({
    where: { gradeId, grade: { academicYear: { schoolId } } },
    orderBy: { name: "asc" },
    include: {
      grade: { select: { name: true } },
      _count: { select: { students: true } },
    },
  });
}

export function find(schoolId: string, id: string) {
  return prisma.section.findUnique({
    where: scopedSection(schoolId, id),
    include: {
      grade: true,
      students: { where: { isActive: true }, orderBy: { rollNo: "asc" } },
    },
  });
}

export function findGradeId(schoolId: string, id: string) {
  return prisma.section.findUnique({
    where: scopedSection(schoolId, id),
    select: { gradeId: true },
  });
}

export function create(schoolId: string, input: CreateSection) {
  return prisma.section.create({
    data: { name: input.name, grade: { connect: scopedGrade(schoolId, input.gradeId) } },
  });
}

export function update(schoolId: string, id: string, input: UpdateSection) {
  return prisma.section.update({
    where: scopedSection(schoolId, id),
    data: {
      name: input.name,
      grade: input.gradeId ? { connect: scopedGrade(schoolId, input.gradeId) } : undefined,
    },
  });
}

export function countForGrade(schoolId: string, gradeId: string) {
  return prisma.section.count({ where: { gradeId, grade: { academicYear: { schoolId } } } });
}

export function remove(schoolId: string, id: string, gradeId: string) {
  return prisma.section.delete({ where: { ...scopedSection(schoolId, id), gradeId } });
}
