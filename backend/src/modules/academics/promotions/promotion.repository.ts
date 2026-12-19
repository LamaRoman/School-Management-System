import type { Prisma } from "@prisma/client";
import prisma from "../../../utils/prisma";

const sectionWithGrade = { section: { include: { grade: true } } } as const;
const orderedSections = { sections: { orderBy: { name: "asc" } } } as const;

function scopedStudent(schoolId: string, id: string) {
  return { id, section: { grade: { academicYear: { schoolId } } } };
}

export function findStudent(schoolId: string, id: string) {
  return prisma.student.findUniqueOrThrow({ where: scopedStudent(schoolId, id), include: sectionWithGrade });
}

export function findSection(schoolId: string, id: string) {
  return prisma.section.findUniqueOrThrow({
    where: { id, grade: { academicYear: { schoolId } } },
    include: { grade: true },
  });
}

export function transferStudent(schoolId: string, id: string, sectionId: string) {
  return prisma.student.update({
    where: scopedStudent(schoolId, id),
    data: { section: { connect: { id: sectionId, grade: { academicYear: { schoolId } } } } },
    include: sectionWithGrade,
  });
}

export function inTransaction<T>(run: (tx: Prisma.TransactionClient) => Promise<T>) {
  return prisma.$transaction(run);
}

export async function lockTargetYear(tx: Prisma.TransactionClient, schoolId: string, yearId: string) {
  await tx.$queryRaw`
    SELECT id FROM academic_years WHERE id = ${yearId} AND school_id = ${schoolId} FOR NO KEY UPDATE
  `;
  return tx.academicYear.findUniqueOrThrow({ where: { id: yearId, schoolId }, select: { yearBS: true } });
}

export function countGrades(tx: Prisma.TransactionClient, yearId: string) {
  return tx.grade.count({ where: { academicYearId: yearId } });
}

export async function readStructure(tx: Prisma.TransactionClient, yearId: string) {
  const grades = await tx.grade.findMany({
    where: { academicYearId: yearId },
    orderBy: { displayOrder: "asc" },
    include: {
      ...orderedSections,
      subjects: { orderBy: { displayOrder: "asc" } },
      observationCategories: { where: { isActive: true } },
    },
  });
  const examTypes = await tx.examType.findMany({
    where: { academicYearId: yearId },
    orderBy: { displayOrder: "asc" },
  });
  const policies = await tx.gradingPolicy.findMany({
    where: { examType: { academicYearId: yearId } },
  });
  return { grades, examTypes, policies };
}

export function createGrade(tx: Prisma.TransactionClient, data: Prisma.GradeUncheckedCreateInput) {
  return tx.grade.create({ data });
}

export function createExamType(tx: Prisma.TransactionClient, data: Prisma.ExamTypeUncheckedCreateInput) {
  return tx.examType.create({ data });
}

export function createPolicy(tx: Prisma.TransactionClient, data: Prisma.GradingPolicyUncheckedCreateInput) {
  return tx.gradingPolicy.create({ data });
}

export function findGrade(schoolId: string, id: string) {
  return prisma.grade.findUniqueOrThrow({ where: { id, academicYear: { schoolId } } });
}

export function listActiveStudents(schoolId: string, gradeId: string) {
  return prisma.student.findMany({
    where: { section: { gradeId, grade: { academicYear: { schoolId } } }, status: "ACTIVE" },
    include: { section: true },
    orderBy: [{ section: { name: "asc" } }, { rollNo: "asc" }],
  });
}

export function listResults(yearId: string, studentIds: string[]) {
  return prisma.consolidatedResult.findMany({
    where: { academicYearId: yearId, studentId: { in: studentIds } },
  });
}

export function listTargetGrades(schoolId: string, yearId: string) {
  return prisma.grade.findMany({
    where: { academicYearId: yearId, academicYear: { schoolId } },
    orderBy: { displayOrder: "asc" },
    include: orderedSections,
  });
}

export function countSourceStudents(schoolId: string, gradeId: string, studentIds: string[]) {
  return prisma.student.count({
    where: {
      id: { in: studentIds },
      section: { grade: { id: gradeId, academicYear: { schoolId } } },
    },
  });
}

export type StudentChange = {
  studentId: string;
  data: Pick<Prisma.StudentUncheckedUpdateInput, "sectionId" | "status" | "rollNo" | "isActive">;
};

export function applyChanges(schoolId: string, changes: StudentChange[]) {
  return prisma.$transaction(changes.map(({ studentId, data }) =>
    prisma.student.update({ where: scopedStudent(schoolId, studentId), data }),
  ));
}
