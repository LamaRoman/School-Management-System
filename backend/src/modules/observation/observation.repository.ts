import prisma from "../../utils/prisma";
import type { CreateCategory, SaveResults, UpdateCategory } from "./observation.validation";

function gradeScope(schoolId: string) {
  return { grade: { academicYear: { schoolId } } };
}

function studentScope(schoolId: string) {
  return { archivedAt: null, section: gradeScope(schoolId) };
}

export function listCategories(schoolId: string, gradeId: string) {
  return prisma.observationCategory.findMany({
    where: { ...gradeScope(schoolId), gradeId, isActive: true },
    orderBy: { displayOrder: "asc" },
  });
}

export function createCategory(schoolId: string, { gradeId, name, nameNp, displayOrder }: CreateCategory) {
  return prisma.observationCategory.create({
    data: { name, nameNp, displayOrder, grade: { connect: { id: gradeId, academicYear: { schoolId } } } },
  });
}

export function createCategories(schoolId: string, categories: CreateCategory[]) {
  return prisma.$transaction(categories.map(category => createCategory(schoolId, category)));
}

export function findCategory(schoolId: string, id: string) {
  return prisma.observationCategory.findUniqueOrThrow({
    where: { id, ...gradeScope(schoolId) },
    select: { id: true },
  });
}

export function updateCategory(schoolId: string, id: string, data: UpdateCategory) {
  return prisma.observationCategory.update({ where: { id, ...gradeScope(schoolId) }, data });
}

export function findSectionGrade(schoolId: string, sectionId: string) {
  return prisma.section.findUniqueOrThrow({ where: { id: sectionId, ...gradeScope(schoolId) }, select: { gradeId: true } });
}

export function listStudents(schoolId: string, sectionId: string) {
  return prisma.student.findMany({
    where: { sectionId, ...studentScope(schoolId), isActive: true },
    orderBy: { rollNo: "asc" },
    select: { id: true, name: true, rollNo: true },
  });
}

export function listResults(examTypeId: string, studentIds: string[], categoryIds: string[]) {
  return prisma.observationResult.findMany({
    where: { examTypeId, studentId: { in: studentIds }, categoryId: { in: categoryIds } },
    select: { studentId: true, categoryId: true, grade: true },
  });
}

export function countStudents(schoolId: string, ids: string[]) {
  return prisma.student.count({ where: { id: { in: ids }, ...studentScope(schoolId) } });
}

export function listStudentSections(schoolId: string, studentIds: string[]) {
  return prisma.student.findMany({
    where: { id: { in: studentIds }, ...studentScope(schoolId) },
    select: { sectionId: true },
    distinct: ["sectionId"],
  });
}

export function countCategories(schoolId: string, ids: string[]) {
  return prisma.observationCategory.count({ where: { id: { in: ids }, ...gradeScope(schoolId) } });
}

export function upsertResults({ examTypeId, academicYearId, entries }: SaveResults) {
  return prisma.$transaction(entries.map(({ studentId, categoryId, grade }) => {
    const key = { studentId, categoryId, examTypeId, academicYearId };
    return prisma.observationResult.upsert({
      where: { studentId_categoryId_examTypeId_academicYearId: key },
      update: { grade },
      create: { ...key, grade },
    });
  }));
}

export function findStudentGrade(schoolId: string, id: string) {
  return prisma.student.findUniqueOrThrow({
    where: { id, ...studentScope(schoolId) },
    select: { section: { select: { gradeId: true } } },
  });
}
