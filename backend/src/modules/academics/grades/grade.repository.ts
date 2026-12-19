import prisma from "../../../utils/prisma";
import type { CreateGrade, UpdateGrade } from "./grade.validation";

const sectionDetails = {
  orderBy: { name: "asc" },
  include: { _count: { select: { students: true } } },
} as const;

const counts = { select: { subjects: true, sections: true } } as const;

function scopedGrade(schoolId: string, id: string) {
  return { id, academicYear: { schoolId } };
}

export function list(schoolId: string, academicYearId?: string) {
  return prisma.grade.findMany({
    where: { academicYear: { schoolId }, academicYearId },
    orderBy: { displayOrder: "asc" },
    include: { sections: sectionDetails, _count: counts },
  });
}

export function find(schoolId: string, id: string) {
  return prisma.grade.findUnique({
    where: scopedGrade(schoolId, id),
    include: {
      sections: sectionDetails,
      subjects: { orderBy: { displayOrder: "asc" } },
    },
  });
}

export function createWithSections(schoolId: string, data: CreateGrade, sectionNames: string[]) {
  // Prisma commits the nested inserts together, including the initial sections.
  return prisma.grade.create({
    data: {
      name: data.name,
      displayOrder: data.displayOrder,
      academicYear: { connect: { id: data.academicYearId, schoolId } },
      sections: { create: sectionNames.map(name => ({ name })) },
    },
    include: { sections: { orderBy: { name: "asc" } }, _count: counts },
  });
}

export function update(schoolId: string, id: string, data: UpdateGrade) {
  const { academicYearId, ...fields } = data;
  return prisma.grade.update({
    where: scopedGrade(schoolId, id),
    data: {
      ...fields,
      academicYear: academicYearId ? { connect: { id: academicYearId, schoolId } } : undefined,
    },
  });
}

export function remove(schoolId: string, id: string) {
  return prisma.grade.delete({ where: scopedGrade(schoolId, id) });
}
