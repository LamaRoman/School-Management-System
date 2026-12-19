import type { Prisma } from "@prisma/client";
import prisma from "../../utils/prisma";

export interface Days {
  present: number;
  total: number;
}

type ExamRef = { id: string; academicYearId: string };

export async function suggestAttendancePeriod(
  sectionId: string,
  exam: ExamRef,
  yearStart?: string | null,
  yearEnd?: string | null,
) {
  const exams = await prisma.examType.findMany({
    where: { academicYearId: exam.academicYearId },
    orderBy: [{ displayOrder: "asc" }, { createdAt: "asc" }, { id: "asc" }],
    select: {
      id: true,
      resultStatuses: {
        where: { sectionId },
        select: { attendanceStartDate: true, attendanceEndDate: true },
      },
    },
  });
  const index = exams.findIndex(({ id }) => id === exam.id);
  const previousEnd = exams[index - 1]?.resultStatuses[0]?.attendanceEndDate;
  if (index < 0 || (index > 0 && !previousEnd)) return null;

  const nextStart = exams.slice(index + 1)
    .map(({ resultStatuses }) => resultStatuses[0]?.attendanceStartDate)
    .filter((date): date is string => !!date)
    .sort()[0];
  const { _min, _max } = await prisma.dailyAttendance.aggregate({
    where: {
      academicYearId: exam.academicYearId,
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
  return _min.date && _max.date ? { startDate: _min.date, endDate: _max.date } : null;
}

/** Save one section's report-card attendance using inclusive BS dates. */
export async function saveExamAttendance(
  db: Prisma.TransactionClient,
  exam: ExamRef,
  sectionId: string,
  startDate: string,
  endDate: string,
  savedAt: Date,
): Promise<number> {
  const students = await db.student.findMany({
    where: { sectionId, isActive: true },
    select: { id: true },
  });
  if (students.length === 0) return 0;

  const rows = await db.dailyAttendance.groupBy({
    by: ["studentId", "status"],
    where: {
      studentId: { in: students.map(({ id }) => id) },
      academicYearId: exam.academicYearId,
      date: { gte: startDate, lte: endDate },
    },
    _count: { _all: true },
  });
  const totals = new Map(students.map(({ id }) => [id, {
    studentId: id,
    examTypeId: exam.id,
    presentDays: 0,
    totalDays: 0,
    frozenAt: savedAt,
  }]));
  for (const row of rows) {
    const snapshot = totals.get(row.studentId)!;
    snapshot.totalDays += row._count._all;
    if (row.status === "PRESENT") snapshot.presentDays += row._count._all;
  }

  await db.examAttendance.deleteMany({
    where: { examTypeId: exam.id, studentId: { in: [...totals.keys()] } },
  });
  await db.examAttendance.createMany({ data: [...totals.values()] });
  return students.length;
}

/** Use the saved terminal figures for previews, exports, and reprints. */
export async function termAttendance(studentIds: string[], exam: ExamRef): Promise<Map<string, Days>> {
  const frozen = await prisma.examAttendance.findMany({
    where: { examTypeId: exam.id, studentId: { in: studentIds } },
    select: { studentId: true, presentDays: true, totalDays: true },
  });
  return new Map(frozen.map((row) => [row.studentId, { present: row.presentDays, total: row.totalDays }]));
}

/** Read all required terminal snapshots together for the annual card. */
export async function annualReportAttendance(studentId: string, termIds: string[], finalExamTypeId?: string) {
  const examTypeIds = [...new Set(finalExamTypeId ? [...termIds, finalExamTypeId] : termIds)];
  const snapshots = await prisma.examAttendance.findMany({
    where: { studentId, examTypeId: { in: examTypeIds } },
    select: { examTypeId: true, presentDays: true, totalDays: true },
  });
  const final = snapshots.find((snapshot) => snapshot.examTypeId === finalExamTypeId);
  const annualAttendancePending = examTypeIds.length === 0 || snapshots.length !== examTypeIds.length;
  return {
    attendance: annualAttendancePending ? undefined : snapshots.reduce(
      (sum, snapshot) => ({
        presentDays: sum.presentDays + snapshot.presentDays,
        totalDays: sum.totalDays + snapshot.totalDays,
      }),
      { presentDays: 0, totalDays: 0 },
    ),
    annualAttendancePending,
    finalTermAttendance: final ? { presentDays: final.presentDays, totalDays: final.totalDays } : undefined,
  };
}

/** How the card receives it: nothing when no attendance was taken in that period. */
export function cardAttendance(d: Days | undefined) {
  return d && d.total > 0 ? { presentDays: d.present, totalDays: d.total } : undefined;
}
