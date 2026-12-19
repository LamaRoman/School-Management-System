import prisma from "../../utils/prisma";

export function findColumnSettings(schoolId: string) {
  return prisma.reportCardSettings.findUnique({
    where: { schoolId },
  });
}

export function findGradeCategories(ofStudentsGrade: { gradeId: string; isActive: boolean }) {
  return prisma.observationCategory.findMany({ where: ofStudentsGrade, orderBy: { displayOrder: "asc" } });
}

export function findStudentObservations(studentId: string, examTypeId: string, ofStudentsGrade: { gradeId: string; isActive: boolean }) {
  return prisma.observationResult.findMany({ where: { studentId, examTypeId, category: ofStudentsGrade } });
}

export function listActiveCategories(gradeId: string) {
  return prisma.observationCategory.findMany({
    where: { gradeId, isActive: true },
    orderBy: { displayOrder: "asc" },
  });
}

export function listClassObservations(studentIds: string[], examTypeId: string, categoryIds: string[]) {
  return prisma.observationResult.findMany({
    where: {
      studentId: { in: studentIds },
      examTypeId,
      categoryId: { in: categoryIds },
    },
  });
}

export function findDownloadAccount(userId: string) {
  return prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, email: true, role: true, schoolId: true, isActive: true, sessionVersion: true },
  });
}

export function listActiveStudents(sectionId: string) {
  return prisma.student.findMany({
    where: { sectionId, isActive: true },
    orderBy: { rollNo: "asc" },
    select: { id: true },
  });
}

export function findSection(sectionId: string) {
  return prisma.section.findUniqueOrThrow({ where: { id: sectionId } });
}

export function findSectionWithGrade(sectionId: string) {
  return prisma.section.findUniqueOrThrow({
    where: { id: sectionId },
    include: { grade: true },
  });
}

export function findFinalExam(academicYearId: string) {
  return prisma.examType.findFirst({ where: { isFinal: true, academicYearId } });
}

export function findAcademicYear(academicYearId: string) {
  return prisma.academicYear.findUniqueOrThrow({ where: { id: academicYearId } });
}
