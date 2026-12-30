import { Prisma } from "@prisma/client";
import prisma from "../../../utils/prisma";

export function findTeacher(userId: string) {
  return prisma.user.findUnique({ where: { id: userId }, select: { teacherId: true } });
}

export function findGradeYear(gradeId: string) {
  return prisma.grade.findUniqueOrThrow({
    where: { id: gradeId },
    include: { academicYear: true },
  });
}

export function findStatusWithTeacher(examTypeId: string, sectionId: string) {
  return prisma.examResultStatus.findUnique({
    where: { examTypeId_sectionId: { examTypeId, sectionId } },
    include: {
      markedReadyBy: { select: { name: true } },
    },
  });
}

export function listGradeSections(academicYearId: string) {
  return prisma.grade.findMany({
    where: { academicYearId },
    orderBy: { displayOrder: "asc" },
    select: {
      id: true,
      name: true,
      sections: {
        orderBy: { name: "asc" },
        select: {
          id: true,
          name: true,
          _count: { select: { students: { where: { isActive: true } } } },
        },
      },
    },
  });
}

export function listStatuses(examTypeId: string, academicYearId: string) {
  return prisma.examResultStatus.findMany({
    where: { examTypeId, section: { grade: { academicYearId } } },
    include: { markedReadyBy: { select: { name: true } } },
  });
}

export function countMarksByStudent(examTypeId: string, academicYearId: string) {
  return prisma.mark.groupBy({
    by: ["studentId"],
    where: { examTypeId, student: { section: { grade: { academicYearId } } } },
    _count: { _all: true },
  });
}

export function listStudentSections(studentIds: string[]) {
  return prisma.student.findMany({
    where: { id: { in: studentIds } },
    select: { id: true, sectionId: true },
  });
}

export function findStatus(examTypeId: string, sectionId: string) {
  return prisma.examResultStatus.findUnique({
    where: { examTypeId_sectionId: { examTypeId, sectionId } },
    select: { status: true },
  });
}

export function markReady(examTypeId: string, sectionId: string, teacherId: string | null, status: "PUBLISHED" | "READY" | "DRAFT") {
  return prisma.examResultStatus.upsert({
    where: { examTypeId_sectionId: { examTypeId, sectionId } },
    update: { status, markedReadyById: teacherId, markedReadyAt: new Date() },
    create: {
      examTypeId,
      sectionId,
      status: "READY",
      markedReadyById: teacherId,
      markedReadyAt: new Date(),
    },
  });
}

export function reopen(examTypeId: string, sectionId: string, status: "PUBLISHED" | "READY" | "DRAFT") {
  return prisma.examResultStatus.upsert({
    where: { examTypeId_sectionId: { examTypeId, sectionId } },
    update: { status, markedReadyById: null, markedReadyAt: null },
    create: { examTypeId, sectionId, status: "DRAFT" },
  });
}

export function inTransaction<T>(run: (tx: Prisma.TransactionClient) => Promise<T>, options?: { timeout?: number; maxWait?: number }) {
  return prisma.$transaction(run, options);
}

export function lockSectionAttendance(tx: Prisma.TransactionClient, sectionId: string) {
  return tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${`exam-attendance:${sectionId}`}, 0))`;
}

export function findAttendancePeriod(tx: Prisma.TransactionClient, examTypeId: string, sectionId: string) {
  return tx.examResultStatus.findUnique({
    where: { examTypeId_sectionId: { examTypeId, sectionId } },
    select: { attendanceStartDate: true, attendanceEndDate: true, attendanceSavedAt: true },
  });
}

export function findOverlappingAttendance(tx: Prisma.TransactionClient, examTypeId: string, sectionId: string, startDate: string, endDate: string, academicYearId: string) {
  return tx.examResultStatus.findFirst({
    where: {
      sectionId,
      examTypeId: { not: examTypeId },
      examType: { academicYearId },
      attendanceStartDate: { lte: endDate },
      attendanceEndDate: { gte: startDate },
    },
    select: { examType: { select: { name: true } } },
  });
}

export function saveAttendancePeriod(tx: Prisma.TransactionClient, examTypeId: string, sectionId: string, attendance: { attendanceStartDate: string; attendanceEndDate: string; attendanceSavedAt: Date }) {
  return tx.examResultStatus.upsert({
    where: { examTypeId_sectionId: { examTypeId, sectionId } },
    create: { examTypeId, sectionId, ...attendance },
    update: attendance,
  });
}
