import prisma from "../../utils/prisma";

export function findSection(sectionId: unknown) {
  return prisma.section.findUniqueOrThrow({
    where: { id: String(sectionId) },
    include: { grade: true },
  });
}

export function listStudents(sectionId: unknown) {
  return prisma.student.findMany({
    where: { sectionId: String(sectionId), isActive: true },
    orderBy: { rollNo: "asc" },
    select: { id: true, name: true, rollNo: true },
  });
}

export function listSubjects(gradeId: string) {
  return prisma.subject.findMany({
    where: { gradeId: gradeId },
    orderBy: { displayOrder: "asc" },
    select: { id: true, name: true, fullTheoryMarks: true, fullPracticalMarks: true, creditHour: true, isOptional: true },
  });
}

export function listTermMarks(examTypeId: unknown, academicYearId: unknown, studentIds: string[]) {
  return prisma.mark.findMany({
    where: {
      examTypeId: String(examTypeId),
      academicYearId: String(academicYearId),
      studentId: { in: studentIds },
    },
  });
}

export function findExam(examTypeId: unknown) {
  return prisma.examType.findUniqueOrThrow({
    where: { id: String(examTypeId) },
  });
}

export function listTermElectives(studentIds: string[]) {
  return prisma.studentOptionalSubject.findMany({
    where: { studentId: { in: studentIds } },
    select: { studentId: true, subjectId: true },
  });
}

export function listPolicies(gradeId: string, academicYearId: unknown) {
  return prisma.gradingPolicy.findMany({
    where: { gradeId: gradeId, examType: { academicYearId: String(academicYearId) } },
    include: { examType: true },
    orderBy: { examType: { displayOrder: "asc" } },
  });
}

export function listYearMarks(academicYearId: unknown, studentIds: string[]) {
  return prisma.mark.findMany({
    where: { academicYearId: String(academicYearId), examType: { academicYearId: String(academicYearId) }, studentId: { in: studentIds } },
  });
}

export function listYearElectives(gradeId: string, studentIds: string[]) {
  return prisma.studentOptionalSubject.findMany({
    where: { studentId: { in: studentIds }, subject: { gradeId: gradeId } },
    select: { studentId: true, subjectId: true },
  });
}
