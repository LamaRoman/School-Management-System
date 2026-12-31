import type { Prisma } from "@prisma/client";
import prisma from "../../../utils/prisma";
import { ConflictError } from "../../../errors/ConflictError";

const sectionWithGrade = { section: { include: { grade: true } } } as const;
const orderedSections = { sections: { orderBy: { name: "asc" } } } as const;

function scopedStudent(schoolId: string, id: string) {
  return { id, archivedAt: null, section: { grade: { academicYear: { schoolId } } } };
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

export function listSectionRolls(schoolId: string, sectionId: string, studentId: string) {
  return prisma.student.findMany({
    where: { sectionId, id: { not: studentId }, rollNo: { not: null }, section: { grade: { academicYear: { schoolId } } } },
    select: { rollNo: true },
  });
}

export function transferStudent(schoolId: string, id: string, sectionId: string, rollNo: number | null) {
  return prisma.student.update({
    where: scopedStudent(schoolId, id),
    data: { rollNo, section: { connect: { id: sectionId, grade: { academicYear: { schoolId } } } } },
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
    where: { archivedAt: null, section: { gradeId, grade: { academicYear: { schoolId } } }, status: "ACTIVE" },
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
      id: { in: studentIds }, archivedAt: null,
      section: { grade: { id: gradeId, academicYear: { schoolId } } },
    },
  });
}

export type StudentChange = {
  studentId: string;
  data: Pick<Prisma.StudentUncheckedUpdateInput, "sectionId" | "status" | "rollNo" | "isActive">;
  promotionDestination?: string;
};

export function applyChanges(schoolId: string, sourceYearId: string, sourceGradeId: string, changes: StudentChange[]) {
  return prisma.$transaction(async tx => {
    // Stable lock order for overlapping batches. Recheck source placement after
    // obtaining each UPDATE lock: stale/concurrent moves cannot write history.
    for (const { studentId, data, promotionDestination } of [...changes].sort((a,b)=>a.studentId.localeCompare(b.studentId))) {
      const changed = await tx.student.updateMany({ where: { id: studentId, status: "ACTIVE", isActive: true,
        section: { gradeId: sourceGradeId, grade: { academicYearId: sourceYearId, academicYear: { schoolId } } } }, data });
      if (changed.count !== 1) throw new ConflictError("A student’s source placement has changed. Refresh the list and try again.");
      // Existing placement trigger records old year/roll for cross-year moves.
      // This independent result snapshot preserves the actual promotion outcome,
      // even if the student transfers or advances again in later years. Never
      // invent grades or overwrite previously recorded GPA/percentage/remarks.
      if (promotionDestination !== undefined) {
        await tx.consolidatedResult.upsert({ where: { studentId_academicYearId: { studentId, academicYearId: sourceYearId } },
          create: { studentId, academicYearId: sourceYearId, gradeId: sourceGradeId, promoted: true, promotedTo: promotionDestination },
          update: { gradeId: sourceGradeId, promoted: true, promotedTo: promotionDestination } });
      } else {
        await tx.consolidatedResult.updateMany({ where: { studentId, academicYearId: sourceYearId }, data: { promoted: false, promotedTo: null } });
      }
    }
  });
}
