import { Prisma } from "@prisma/client";
import prisma from "../../../utils/prisma";
import { activeTeacherAssignment } from "../../users/teacherAssignmentScope";
import type { z } from "zod";
import type * as validation from "./mark.validation";

export function list(where: Prisma.MarkWhereInput) {
  return prisma.mark.findMany({
    where,
    include: {
      student: { select: { id: true, name: true, rollNo: true } },
      subject: { select: { id: true, name: true, fullTheoryMarks: true, fullPracticalMarks: true } },
      examType: { select: { id: true, name: true } },
    },
    orderBy: { student: { rollNo: "asc" } },
  });
}

export function findSubject(subjectId: string) {
  return prisma.subject.findUniqueOrThrow({ where: { id: subjectId } });
}

export function listStudentSections(gradeId: string, schoolId: string, uniqueStudentIds: string[]) {
  return prisma.student.findMany({
    where: {
      id: { in: uniqueStudentIds }, archivedAt: null,
      section: { grade: { id: gradeId, academicYear: { schoolId } } },
    },
    select: { sectionId: true },
  });
}

export function countElectives(subjectId: string, uniqueStudentIds: string[]) {
  return prisma.studentOptionalSubject.count({
    where: { subjectId, studentId: { in: uniqueStudentIds } },
  });
}

export function inTransaction<T>(run: (tx: Prisma.TransactionClient) => Promise<T>, options?: { timeout?: number; maxWait?: number }) {
  return prisma.$transaction(run, options);
}

export function findTeacher(tx: Prisma.TransactionClient, userId: string) {
  return tx.user.findUnique({ where: { id: userId }, select: { teacherId: true } });
}

export function listTeacherAssignments(tx: Prisma.TransactionClient, teacherId: string, subjectId: string, sectionIds: string[]) {
  return tx.teacherAssignment.findMany({
    where: {
      teacherId: teacherId, subjectId, sectionId: { in: sectionIds }, isClassTeacher: false,
      ...activeTeacherAssignment(),
    },
    select: { sectionId: true },
  });
}

export function upsertMark(tx: Prisma.TransactionClient, examTypeId: string, academicYearId: string, subjectId: string, m: z.infer<typeof validation.saveSchema>["marks"][number], fullPracticalMarks: number) {
  return tx.mark.upsert({
    where: {
      studentId_subjectId_examTypeId_academicYearId: {
        studentId: m.studentId,
        subjectId,
        examTypeId,
        academicYearId,
      },
    },
    update: {
      theoryMarks: m.isAbsent ? null : m.theoryMarks,
      practicalMarks: m.isAbsent ? null : m.practicalMarks,
      isAbsent: m.isAbsent,
    },
    create: {
      studentId: m.studentId,
      subjectId,
      examTypeId,
      academicYearId,
      theoryMarks: m.isAbsent ? null : m.theoryMarks,
      practicalMarks: m.isAbsent ? null : (m.practicalMarks ?? (fullPracticalMarks > 0 ? null : 0)),
      isAbsent: m.isAbsent,
    },
  });
}
