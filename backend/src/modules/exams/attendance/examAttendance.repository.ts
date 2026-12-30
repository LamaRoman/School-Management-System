import { Prisma } from "@prisma/client";
import prisma from "../../../utils/prisma";

export function listExamPeriods(sectionId: string, academicYearId: string) {
  return prisma.examType.findMany({
    where: { academicYearId: academicYearId },
    orderBy: [{ displayOrder: "asc" }, { createdAt: "asc" }, { id: "asc" }],
    select: {
      id: true,
      examRoutines: {
        where: { grade: { sections: { some: { id: sectionId } } } },
        orderBy: { examDate: "desc" },
        take: 1,
        select: { examDate: true },
      },
      resultStatuses: {
        where: { sectionId },
        select: { attendanceStartDate: true, attendanceEndDate: true },
      },
    },
  });
}

export function findAttendanceDateBounds(sectionId: string, academicYearId: string, yearStart?: string | null, yearEnd?: string | null, previousEnd?: string | null, nextStart?: string) {
  return prisma.dailyAttendance.aggregate({
    where: {
      academicYearId: academicYearId,
      student: { sectionId, isActive: true },
      date: {
        gte: yearStart?.replace(/-/g, "/"),
        lte: yearEnd?.replace(/-/g, "/"),
        gt: previousEnd ?? undefined,
        lt: nextStart,
      },
    },
    _min: { date: true },
    _max: { date: true },
  });
}

export function listStudents(db: Prisma.TransactionClient, sectionId: string) {
  return db.student.findMany({
    where: { sectionId, isActive: true },
    select: { id: true },
  });
}

export function countAttendance(db: Prisma.TransactionClient, studentIds: string[], startDate: string, endDate: string, academicYearId: string) {
  return db.dailyAttendance.groupBy({
    by: ["studentId", "status"],
    where: {
      studentId: { in: studentIds },
      academicYearId: academicYearId,
      date: { gte: startDate, lte: endDate },
    },
    _count: { _all: true },
  });
}

export function deleteSnapshots(db: Prisma.TransactionClient, examTypeId: string, studentIds: string[]) {
  return db.examAttendance.deleteMany({
    where: { examTypeId: examTypeId, studentId: { in: studentIds } },
  });
}

export function saveSnapshots(db: Prisma.TransactionClient, rows: Prisma.ExamAttendanceCreateManyInput[]) {
  return db.examAttendance.createMany({ data: rows });
}

export function findTermSnapshots(studentIds: string[], examTypeId: string) {
  return prisma.examAttendance.findMany({
    where: { examTypeId: examTypeId, studentId: { in: studentIds } },
    select: { studentId: true, presentDays: true, totalDays: true },
  });
}

export function findAnnualSnapshots(studentId: string, examTypeIds: string[]) {
  return prisma.examAttendance.findMany({
    where: { studentId, examTypeId: { in: examTypeIds } },
    select: { examTypeId: true, presentDays: true, totalDays: true },
  });
}
