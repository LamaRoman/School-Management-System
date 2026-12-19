import prisma from "../../../utils/prisma";

export function findYearPlacement(studentId: string, academicYearId: string) {
  return prisma.studentYearPlacement.findUnique({
    where: { studentId_academicYearId: { studentId, academicYearId } },
    include: { section: { include: { grade: true } } },
  });
}

export function findGrade(gradeId: string, academicYearId: string) {
  return prisma.grade.findFirst({ where: { id: gradeId, academicYearId } });
}
