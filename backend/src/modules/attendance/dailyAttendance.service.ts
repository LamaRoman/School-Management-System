import { BusinessRuleError } from "../../errors/BusinessRuleError";
import { ForbiddenError } from "../../errors/ForbiddenError";
import type { AuthPayload } from "../auth/auth";
import { getDayStatus } from "../calendar/schoolDay.service";
import { verifyAcademicYear, verifySection, verifyStudent } from "../schools/schoolScope";
import * as attendanceRepository from "./dailyAttendance.repository";
import type { SaveAttendance } from "./dailyAttendance.validation";

export async function list(schoolId: string, sectionId: string, date: string, academicYearId: string) {
  await verifySection(sectionId, schoolId);
  await verifyAcademicYear(academicYearId, schoolId);
  const students = await attendanceRepository.listStudents(schoolId, sectionId);
  const records = await attendanceRepository.listDailyRecords(date, academicYearId, students.map(student => student.id));

  const attendance = students.map((student) => {
    const record = records.find((r) => r.studentId === student.id);
    return {
      studentId: student.id,
      studentName: student.name,
      rollNo: student.rollNo,
      status: record?.status || null,
      remarks: record?.remarks || null,
      isMarked: !!record,
    };
  });

  return attendance;
}

export async function save(schoolId: string, actor: AuthPayload, input: SaveAttendance) {
  const { sectionId, date, academicYearId, records, clearStudentIds } = input;
  await verifySection(sectionId, schoolId);
  await verifyAcademicYear(academicYearId, schoolId);
  const teacherId = await attendanceRepository.findTeacherId(actor.userId);

  // As before, the last mark for a student wins and marking takes precedence over clearing.
  const byStudent = new Map(records.map(record => [record.studentId, record]));
  const studentIds = [...new Set([...byStudent.keys(), ...clearStudentIds])];
  if (await attendanceRepository.countSectionStudents(sectionId, studentIds) !== studentIds.length) {
    throw new BusinessRuleError("One or more students do not belong to this section");
  }
  if (clearStudentIds.length > 0 && !(await getDayStatus(schoolId, date)).closed) {
    throw new BusinessRuleError("Attendance can only be cleared on a closed day");
  }
  const toClear = [...new Set(clearStudentIds)].filter(id => !byStudent.has(id));

  return attendanceRepository.inTransaction(async tx => {
    if (actor.role === "TEACHER") {
      if (!teacherId) throw new ForbiddenError("Teacher record not found");
      if (!await attendanceRepository.findClassTeacher(tx, teacherId, sectionId)) {
        throw new ForbiddenError("An active class teacher assignment is required to save attendance");
      }
    }
    return attendanceRepository.saveAndRecompute(tx, {
      sectionId, date, academicYearId, records: [...byStudent.values()],
    }, toClear, teacherId);
  });
}

export async function summary(schoolId: string, sectionId: string, academicYearId: string) {
  await verifySection(sectionId, schoolId);
  const students = await attendanceRepository.listStudents(schoolId, sectionId);
  const attendances = await attendanceRepository.listTotals(academicYearId, students.map(student => student.id));

  const summary = students.map((student) => {
    const att = attendances.find((a) => a.studentId === student.id);
    return {
      studentId: student.id,
      studentName: student.name,
      rollNo: student.rollNo,
      totalDays: att?.totalDays || 0,
      presentDays: att?.presentDays || 0,
      absentDays: att?.absentDays || 0,
      attendanceRate: att && att.totalDays > 0
        ? parseFloat(((att.presentDays / att.totalDays) * 100).toFixed(1))
        : 0,
    };
  });

  return summary;
}

export async function studentMonths(schoolId: string, studentId: string, academicYearId: string) {
  await verifyStudent(studentId, schoolId);
  await verifyAcademicYear(academicYearId, schoolId);
  const records = await attendanceRepository.listStudentRecords(studentId, academicYearId);

  // Group by BS month (date is "YYYY/MM/DD"). Index 1..12 = Baisakh..Chaitra.
  // Track the specific absent dates so the profile can list them on demand
  // (present dates are just the complement, so we don't need to send those).
  const byMonth = new Map<number, { present: number; absent: number; absentDates: string[] }>();
  for (const r of records) {
    const month = parseInt(r.date.split("/")[1], 10);
    if (!month || month < 1 || month > 12) continue;
    const bucket = byMonth.get(month) || { present: 0, absent: 0, absentDates: [] };
    if (r.status === "PRESENT") bucket.present++;
    else if (r.status === "ABSENT") { bucket.absent++; bucket.absentDates.push(r.date); }
    byMonth.set(month, bucket);
  }

  const months = [...byMonth.entries()]
    .map(([month, c]) => ({
      month,
      present: c.present,
      absent: c.absent,
      total: c.present + c.absent,
      absentDates: c.absentDates.sort(),
    }))
    .sort((a, b) => a.month - b.month);

  return months;
}
