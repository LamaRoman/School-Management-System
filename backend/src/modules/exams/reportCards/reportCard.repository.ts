import prisma from "../../../utils/prisma";

/** Include only the school fields printed on the report card. */
const CARD_SCHOOL_FIELDS = { name: true, nameNp: true, address: true, logo: true } as const;

export function findSectionWithGrade(sectionId: string) {
  return prisma.section.findUniqueOrThrow({
    where: { id: sectionId },
    include: { grade: true },
  });
}

export function findSchoolExam(examTypeId: string, schoolId: string) {
  return prisma.examType.findFirstOrThrow({ where: { id: examTypeId, academicYear: { schoolId } } });
}

export function findSchoolDetails(schoolId: string) {
  return prisma.school.findUnique({ where: { id: schoolId }, select: CARD_SCHOOL_FIELDS });
}

export function findYear(academicYearId: string) {
  return prisma.academicYear.findUniqueOrThrow({ where: { id: academicYearId } });
}

export function listSectionStudents(sectionId: string) {
  return prisma.student.findMany({
    where: { sectionId, isActive: true },
    include: { section: { include: { grade: true } } },
  });
}

export function listGradeSubjects(gradeId: string) {
  return prisma.subject.findMany({
    where: { gradeId: gradeId },
    orderBy: { displayOrder: "asc" },
  });
}

export function listSectionMarks(studentIds: string[], examTypeId: string, academicYearId: string) {
  return prisma.mark.findMany({
    where: { studentId: { in: studentIds }, examTypeId, academicYearId: academicYearId },
    include: { subject: true },
    orderBy: { subject: { displayOrder: "asc" } },
  });
}

export function listSectionElectives(studentIds: string[]) {
  return prisma.studentOptionalSubject.findMany({
    where: { studentId: { in: studentIds } },
    select: { studentId: true, subjectId: true },
  });
}

export function findStudentWithSection(studentId: string) {
  return prisma.student.findUniqueOrThrow({
    where: { id: studentId, archivedAt: null },
    include: { section: { include: { grade: true } } },
  });
}

export function listStudentExamMarks(studentId: string, examTypeId: string) {
  return prisma.mark.findMany({
    where: { studentId, examTypeId },
    include: { subject: true },
    orderBy: { subject: { displayOrder: "asc" } },
  });
}

export function listStudentElectives(studentId: string) {
  return prisma.studentOptionalSubject.findMany({ where: { studentId }, select: { subjectId: true } });
}

export function findHistoricalGrade(studentId: string, academicYearId: string) {
  return prisma.consolidatedResult.findUnique({
      where: { studentId_academicYearId: { studentId, academicYearId: academicYearId } },
      select: { gradeId: true },
    });
}

export function findSchoolYear(academicYearId: string, schoolId: string) {
  return prisma.academicYear.findFirstOrThrow({ where: { id: academicYearId, schoolId } });
}

export function listAnnualMarks(studentId: string, academicYearId: string) {
  return prisma.mark.findMany({
    where: { studentId, academicYearId, examType: { academicYearId } },
    include: { subject: { select: { gradeId: true } } },
  });
}

export function findConsolidatedResult(studentId: string, academicYearId: string) {
  return prisma.consolidatedResult.findUnique({
    where: { studentId_academicYearId: { studentId, academicYearId } },
  });
}

export function findFinalExam(academicYearId: string) {
  return prisma.examType.findFirst({ where: { isFinal: true, academicYearId } });
}

export function listGradingPolicies(gradeId: string, academicYearId: string) {
  return prisma.gradingPolicy.findMany({
    where: { gradeId, examType: { academicYearId } },
    include: { examType: true },
    orderBy: { examType: { displayOrder: "asc" } },
  });
}
