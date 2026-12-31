import type { Prisma, PrismaClient } from "@prisma/client";

export type MarksImportDb = Pick<PrismaClient, "section" | "examType" | "subject" | "student" | "mark" | "$transaction">;

export function findSectionForPlan(db: MarksImportDb, sectionId: string) {
  return db.section.findUnique({
    where: { id: sectionId },
    include: {
      grade: { include: { academicYear: { include: { school: { select: { name: true } } } }, subjects: true } },
      students: { where: { archivedAt: null }, select: { id: true, name: true, rollNo: true } },
      teachers: { where: { isClassTeacher: true }, include: { teacher: { select: { name: true } } } },
    },
  });
}

export function findExam(db: MarksImportDb, academicYearId: string, name: string) {
  return db.examType.findFirst({ where: { academicYearId, name } });
}

export function listExistingMarks(db: MarksImportDb, examTypeId: string, academicYearId: string, studentIds: string[]) {
  return db.mark.findMany({
    where: { examTypeId, academicYearId, studentId: { in: studentIds } },
    select: { studentId: true, subjectId: true, theoryMarks: true },
  });
}

export function findSection(db: MarksImportDb, id: string) {
  return db.section.findUniqueOrThrow({ where: { id }, include: { grade: true } });
}

export function inTransaction<T>(db: MarksImportDb, write: (tx: Prisma.TransactionClient) => Promise<T>) {
  return db.$transaction(write, { timeout: 60_000 });
}

export function listSubjects(tx: Prisma.TransactionClient, gradeId: string) {
  return tx.subject.findMany({ where: { gradeId } });
}

export function createTheorySubject(tx: Prisma.TransactionClient, gradeId: string, name: string, fullMarks: number, displayOrder: number) {
  return tx.subject.create({ data: { gradeId, name, fullTheoryMarks: fullMarks, fullPracticalMarks: 0, displayOrder } });
}

export function createStudent(tx: Prisma.TransactionClient, sectionId: string, name: string, rollNo: number) {
  return tx.student.create({ data: { sectionId, name, rollNo } });
}

export function findStudent(tx: Prisma.TransactionClient, sectionId: string, rollNo: number) {
  return tx.student.findFirstOrThrow({ where: { sectionId, rollNo, archivedAt: null } });
}

export function upsertTheoryMark(
  tx: Prisma.TransactionClient,
  key: { studentId: string; subjectId: string; examTypeId: string; academicYearId: string },
  theoryMarks: number,
) {
  return tx.mark.upsert({
    where: { studentId_subjectId_examTypeId_academicYearId: key },
    update: { theoryMarks, practicalMarks: 0, isAbsent: false },
    create: { ...key, theoryMarks, practicalMarks: 0 },
  });
}
