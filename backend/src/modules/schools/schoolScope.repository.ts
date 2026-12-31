import prisma from "../../utils/prisma";

export function findAcademicYearInSchool(id: string, schoolId: string) {
  return prisma.academicYear.findFirst({ where: { id, schoolId } });
}

export function findTeacherInSchool(id: string, schoolId: string) {
  return prisma.teacher.findFirst({ where: { id, schoolId } });
}

export function findFeeCategoryInSchool(id: string, schoolId: string) {
  return prisma.feeCategory.findFirst({ where: { id, schoolId } });
}

export function findGradeInSchool(id: string, schoolId: string) {
  return prisma.grade.findFirst({
    where: { id, academicYear: { schoolId } },
  });
}

export function findSectionInSchool(id: string, schoolId: string) {
  return prisma.section.findFirst({
    where: { id, grade: { academicYear: { schoolId } } },
  });
}

export function findStudentInSchool(id: string, schoolId: string) {
  return prisma.student.findFirst({
    where: { id, archivedAt: null, section: { grade: { academicYear: { schoolId } } } },
  });
}

export function findSubjectInSchool(id: string, schoolId: string) {
  return prisma.subject.findFirst({
    where: { id, grade: { academicYear: { schoolId } } },
  });
}

export function findExamTypeInSchool(id: string, schoolId: string) {
  return prisma.examType.findFirst({
    where: { id, academicYear: { schoolId } },
  });
}

export function findSubjectInGrade(subjectId: string, gradeId: string) {
  return prisma.subject.findFirst({ where: { id: subjectId, gradeId } });
}

export function countSubjectsInGrade(subjectIds: string[], gradeId: string) {
  return prisma.subject.count({ where: { id: { in: subjectIds }, gradeId } });
}

export function findSubjectInSection(subjectId: string, sectionId: string) {
  return prisma.subject.findFirst({
    where: { id: subjectId, grade: { sections: { some: { id: sectionId } } } },
  });
}

export function findExamTypeInYear(examTypeId: string, academicYearId: string) {
  return prisma.examType.findFirst({ where: { id: examTypeId, academicYearId } });
}

export function countExamTypesInYear(examTypeIds: string[], academicYearId: string) {
  return prisma.examType.count({ where: { id: { in: examTypeIds }, academicYearId } });
}
