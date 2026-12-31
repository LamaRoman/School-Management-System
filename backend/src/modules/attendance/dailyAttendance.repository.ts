import { Prisma } from "@prisma/client";
import prisma from "../../utils/prisma";
import { activeTeacherAssignment } from "../users/teacherAssignmentScope";
import type { SaveAttendance } from "./dailyAttendance.validation";

export function listStudents(schoolId: string, sectionId: string) {
  return prisma.student.findMany({
    where: { sectionId, isActive: true, section: { grade: { academicYear: { schoolId } } } },
    orderBy: { rollNo: "asc" },
    select: { id: true, name: true, rollNo: true },
  });
}

export function listDailyRecords(date: string, academicYearId: string, studentIds: string[]) {
  return prisma.dailyAttendance.findMany({ where: { date, academicYearId, studentId: { in: studentIds } } });
}

export function listTotals(academicYearId: string, studentIds: string[]) {
  return prisma.attendance.findMany({ where: { academicYearId, studentId: { in: studentIds } } });
}

export function listStudentRecords(studentId: string, academicYearId: string) {
  return prisma.dailyAttendance.findMany({ where: { studentId, academicYearId }, select: { date: true, status: true } });
}

export async function findTeacherId(userId: string) {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { teacherId: true } });
  return user?.teacherId ?? null;
}

export function countSectionStudents(sectionId: string, ids: string[]) {
  return prisma.student.count({ where: { sectionId, archivedAt: null, id: { in: ids } } });
}

export function inTransaction<T>(run: (tx: Prisma.TransactionClient) => Promise<T>) {
  return prisma.$transaction(run);
}

export function findClassTeacher(tx: Prisma.TransactionClient, teacherId: string, sectionId: string) {
  return tx.teacherAssignment.findFirst({
    where: { teacherId, sectionId, isClassTeacher: true, ...activeTeacherAssignment() },
    select: { id: true },
  });
}

/** Write the day and rebuild section totals with set-based statements in the caller's transaction. */
export async function saveAndRecompute(
  tx: Prisma.TransactionClient,
  { sectionId, date, academicYearId, records }: Omit<SaveAttendance, "clearStudentIds">,
  toClear: string[],
  markedById: string | null,
) {
  const rows = records.map(record =>
    Prisma.sql`(${record.studentId}::text, ${record.status}::"AttendanceStatus", ${record.remarks || null}::text)`,
  );
  if (toClear.length > 0) {
    await tx.dailyAttendance.deleteMany({
      where: { studentId: { in: toClear }, date, academicYearId },
    });
  }
  const written = rows.length === 0 ? 0 : await tx.$executeRaw`
    INSERT INTO daily_attendances
      (id, student_id, date, academic_year_id, status, remarks, marked_by_id, created_at, updated_at)
    SELECT gen_random_uuid()::text, v.student_id, ${date}::text, ${academicYearId}::text,
           v.status, v.remarks, ${markedById}::text, NOW(), NOW()
    FROM (VALUES ${Prisma.join(rows)}) AS v(student_id, status, remarks)
    ON CONFLICT (student_id, date, academic_year_id) DO UPDATE
      SET status       = EXCLUDED.status,
          remarks      = EXCLUDED.remarks,
          marked_by_id = EXCLUDED.marked_by_id,
          updated_at   = NOW()
  `;

  // Recompute the year-to-date totals for the section in Postgres. This used
  // to load every daily row each student had for the whole year and count
  // them in JavaScript, once per student: ~800 rows in Baisakh, ~8,800 by
  // Chaitra, on every save. The counting now happens where the rows already
  // are and nothing crosses the wire.
  //
  // The LEFT JOIN keeps the old behaviour of giving every active student in
  // the section a totals row, zeroed if they have no daily rows yet.
  await tx.$executeRaw`
    INSERT INTO attendances
      (id, student_id, academic_year_id, total_days, present_days, absent_days, created_at, updated_at)
    SELECT gen_random_uuid()::text, s.id, ${academicYearId}::text,
           COUNT(d.id),
           COUNT(d.id) FILTER (WHERE d.status = 'PRESENT'),
           COUNT(d.id) FILTER (WHERE d.status = 'ABSENT'),
           NOW(), NOW()
    FROM students s
    LEFT JOIN daily_attendances d
      ON d.student_id = s.id AND d.academic_year_id = ${academicYearId}::text
    WHERE s.section_id = ${sectionId}::text AND s.is_active = true
    GROUP BY s.id
    ON CONFLICT (student_id, academic_year_id) DO UPDATE
      SET total_days   = EXCLUDED.total_days,
          present_days = EXCLUDED.present_days,
          absent_days  = EXCLUDED.absent_days,
          updated_at   = NOW()
  `;

  return written;

}
