import type { Prisma } from "@prisma/client";
import * as repository from "./examAttendance.repository";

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
  const exams = await repository.listExamPeriods(sectionId, exam.academicYearId);
  const index = exams.findIndex(({ id }) => id === exam.id);
  const previousEnd = exams[index - 1]?.resultStatuses[0]?.attendanceEndDate;
  if (index < 0 || (index > 0 && !previousEnd)) return null;

  const nextStart = exams.slice(index + 1)
    .map(({ resultStatuses }) => resultStatuses[0]?.attendanceStartDate)
    .filter((date): date is string => !!date)
    .sort()[0];
  const terminalEnd = exams[index].examRoutines[0]?.examDate;
  const latestAllowed = [yearEnd, terminalEnd].flatMap(date => date ? [date.replace(/-/g, "/")] : []).sort()[0];
  const { _min, _max } = await repository.findAttendanceDateBounds(sectionId, exam.academicYearId, yearStart, latestAllowed, previousEnd, nextStart);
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
  const students = await repository.listStudents(db, sectionId);
  if (students.length === 0) return 0;

  const rows = await repository.countAttendance(db, students.map(({ id }) => id), startDate, endDate, exam.academicYearId);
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

  await repository.deleteSnapshots(db, exam.id, [...totals.keys()]);
  await repository.saveSnapshots(db, [...totals.values()]);
  return students.length;
}

/** Use the saved terminal figures for previews, exports, and reprints. */
export async function termAttendance(studentIds: string[], exam: ExamRef): Promise<Map<string, Days>> {
  const frozen = await repository.findTermSnapshots(studentIds, exam.id);
  return new Map(frozen.map((row) => [row.studentId, { present: row.presentDays, total: row.totalDays }]));
}

/** Read all required terminal snapshots together for the annual card. */
export async function annualReportAttendance(studentId: string, termIds: string[], finalExamTypeId?: string) {
  const examTypeIds = [...new Set(finalExamTypeId ? [...termIds, finalExamTypeId] : termIds)];
  const snapshots = await repository.findAnnualSnapshots(studentId, examTypeIds);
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
