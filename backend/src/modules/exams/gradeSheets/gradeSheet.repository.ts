import prisma from "../../../utils/prisma";

export function findSection(sectionId: string) {
  return prisma.section.findUniqueOrThrow({
    where: { id: sectionId },
    include: { grade: true },
  });
}

export function listStudents(sectionId: string) {
  return prisma.student.findMany({
    where: { sectionId, isActive: true },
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

export function listTermMarks(examTypeId: string, academicYearId: string, studentIds: string[]) {
  return prisma.mark.findMany({
    where: {
      examTypeId,
      academicYearId,
      studentId: { in: studentIds },
    },
  });
}

export function findExam(examTypeId: string) {
  return prisma.examType.findUniqueOrThrow({
    where: { id: examTypeId },
  });
}

export function listTermElectives(studentIds: string[]) {
  return prisma.studentOptionalSubject.findMany({
    where: { studentId: { in: studentIds } },
    select: { studentId: true, subjectId: true },
  });
}

export function listPolicies(gradeId: string, academicYearId: string) {
  return prisma.gradingPolicy.findMany({
    where: { gradeId: gradeId, examType: { academicYearId } },
    include: { examType: true },
    orderBy: { examType: { displayOrder: "asc" } },
  });
}

export function listYearMarks(academicYearId: string, studentIds: string[]) {
  return prisma.mark.findMany({
    where: { academicYearId, examType: { academicYearId }, studentId: { in: studentIds } },
  });
}

export function listYearElectives(gradeId: string, studentIds: string[]) {
  return prisma.studentOptionalSubject.findMany({
    where: { studentId: { in: studentIds }, subject: { gradeId: gradeId } },
    select: { studentId: true, subjectId: true },
  });
}
