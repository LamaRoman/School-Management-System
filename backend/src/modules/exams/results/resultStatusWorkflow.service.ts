import { ForbiddenError } from "../../../errors/ForbiddenError";
import { NotFoundError } from "../../../errors/NotFoundError";
import { ConflictError } from "../../../errors/ConflictError";
import { BusinessRuleError } from "../../../errors/BusinessRuleError";
import { verifySection,verifyExamType,verifyAcademicYear,verifyExamTypeInYear } from "../../schools/schoolScope";
import { getCompleteness,isClassTeacherOf } from "./resultStatus.service";
import { saveExamAttendance,suggestAttendancePeriod } from "../attendance/examAttendance.service";
import { addDaysBS } from "../../calendar/bsRange.service";
import type { AuthPayload } from "../../auth/auth";
import type { z } from "zod";
import * as validation from "./resultStatus.validation";
import * as repository from "./resultStatus.repository";

async function teacherIdOf(userId: string): Promise<string | null> {
  const user = await repository.findTeacher(userId);
  return user?.teacherId ?? null;
}

/**
 * A TEACHER may act on a section only if they are its class teacher. ADMIN is
 * allowed to manage marks readiness when a class teacher is away.
 */
async function assertMayMarkReady(userId: string, role: string, sectionId: string, action = "mark its results complete"): Promise<string | null> {
  if (role === "ADMIN") return null;
  const teacherId = await teacherIdOf(userId);
  if (!teacherId) throw new ForbiddenError("Teacher record not found");
  if (!(await isClassTeacherOf(teacherId, sectionId))) {
    throw new ForbiddenError(`Only this section's class teacher can ${action}`);
  }
  return teacherId;
}

async function examForSection(sectionId: string, examTypeId: string, schoolId: string) {
  const section = await verifySection(sectionId, schoolId);
  const grade = await repository.findGradeYear(section.gradeId);
  const exam = await verifyExamTypeInYear(examTypeId, grade.academicYearId);
  return { exam, year: grade.academicYear };
}

function readiness(row: { status: string; markedReadyAt: Date | null } | null) {
  if (row?.status === "PUBLISHED") return row.markedReadyAt ? "READY" : "DRAFT";
  return row?.status ?? "DRAFT";
}

export async function sectionStatus(schoolId: string, actor: AuthPayload, params: { sectionId: string; examTypeId: string }) {
  const { sectionId, examTypeId } = params;
  const { exam, year } = await examForSection(sectionId, examTypeId, schoolId);
  await assertMayMarkReady(actor.userId, actor.role, sectionId, "view its results status");

  const [row, completeness] = await Promise.all([
    repository.findStatusWithTeacher(examTypeId, sectionId),
    getCompleteness(sectionId, examTypeId),
  ]);

  const attendance = row?.attendanceStartDate && row.attendanceEndDate && row.attendanceSavedAt
    ? { startDate: row.attendanceStartDate, endDate: row.attendanceEndDate, savedAt: row.attendanceSavedAt }
    : null;
  const suggestedAttendance = attendance ? null : await suggestAttendancePeriod(sectionId, exam, year.startDate, year.endDate);

  return {
      status: readiness(row ?? null),
      markedReadyAt: row?.markedReadyAt ?? null,
      markedReadyBy: row?.markedReadyBy?.name ?? null,
      attendance,
      suggestedAttendance,
      completeness,
    };
}

export async function overview(schoolId: string, query: z.infer<typeof validation.overviewSchema>) {
  const { academicYearId, examTypeId } = query;
  await verifyAcademicYear(academicYearId, schoolId);
  const examType = await verifyExamType(examTypeId, schoolId);
  if (examType.academicYearId !== academicYearId) {
    throw new NotFoundError("Exam type not found for this academic year");
  }

  const [grades, statuses, markCounts] = await Promise.all([
    repository.listGradeSections(academicYearId),
    repository.listStatuses(examTypeId, academicYearId),
    // One grouped count rather than a completeness pass per section: the
    // overview only needs "has entry started", and the detail endpoint above
    // is there for the section a admin actually opens.
    repository.countMarksByStudent(examTypeId, academicYearId),
  ]);

  const statusBySection = new Map(statuses.map((s) => [s.sectionId, s]));
  const studentsWithMarks = new Set(markCounts.map((m) => m.studentId));
  const sectionOfStudent = await repository.listStudentSections([...studentsWithMarks]);
  const startedSections = new Set(sectionOfStudent.map((s) => s.sectionId));

  const data = grades.map((grade) => ({
    gradeId: grade.id,
    gradeName: grade.name,
    sections: grade.sections.map((section) => {
      const row = statusBySection.get(section.id);
      return {
        sectionId: section.id,
        sectionName: section.name,
        studentCount: section._count.students,
        status: readiness(row ?? null),
        markedReadyBy: row?.markedReadyBy?.name ?? null,
        markedReadyAt: row?.markedReadyAt ?? null,
        publishedAt: row?.publishedAt ?? null,
        entryStarted: startedSections.has(section.id),
      };
    }),
  }));

  return data;
}

export async function markReady(schoolId: string, actor: AuthPayload, body: z.infer<typeof validation.markReadySchema>) {
  const { sectionId, examTypeId } = body;

  await examForSection(sectionId, examTypeId, schoolId);

  const teacherId = await assertMayMarkReady(actor.userId, actor.role, sectionId);

  const existing = await repository.findStatus(examTypeId, sectionId);

  await repository.markReady(examTypeId, sectionId, teacherId, existing?.status === "PUBLISHED" ? "PUBLISHED" : "READY");

  // Reported back rather than blocked on: the teacher has already seen this
  // list and chosen to proceed, and the admin publishing later should see the
  // same figure.
  const completeness = await getCompleteness(sectionId, examTypeId);
  return { status: "READY", missingCount: completeness.missingCount };
}

export async function reopen(schoolId: string, actor: AuthPayload, body: z.infer<typeof validation.reopenSchema>) {
  const { sectionId, examTypeId } = body;

  await examForSection(sectionId, examTypeId, schoolId);
  await assertMayMarkReady(actor.userId, actor.role, sectionId);

  const existing = await repository.findStatus(examTypeId, sectionId);

  await repository.reopen(examTypeId, sectionId, existing?.status === "PUBLISHED" ? "PUBLISHED" : "DRAFT");

  return { status: "DRAFT" };
}

export async function saveAttendance(schoolId: string, actor: AuthPayload, body: z.infer<typeof validation.saveAttendanceSchema>) {
  const { sectionId, examTypeId, startDate: requestedStart, endDate: requestedEnd, expectedSavedAt } = body;
  const { exam, year } = await examForSection(sectionId, examTypeId, schoolId);
  await assertMayMarkReady(actor.userId, actor.role, sectionId, "save its report-card attendance");

  const yearStart = year.startDate?.replace(/-/g, "/");
  const yearEnd = year.endDate?.replace(/-/g, "/");

  const data = await repository.inTransaction(async (tx) => {
    // Serialize period changes for this section, including across different exams.
    await repository.lockSectionAttendance(tx, sectionId);
    const saved = await repository.findAttendancePeriod(tx, examTypeId, sectionId);
    const savedStart = saved?.attendanceStartDate;
    const savedEnd = saved?.attendanceEndDate;
    if (expectedSavedAt && (!savedStart || !savedEnd || saved?.attendanceSavedAt?.getTime() !== Date.parse(expectedSavedAt))) {
      throw new ConflictError("Saved attendance has changed. Refresh Results before editing the dates.");
    }
    const startDate = expectedSavedAt ? requestedStart : savedStart ?? requestedStart;
    const endDate = expectedSavedAt ? requestedEnd : savedEnd ?? requestedEnd;
    if (!expectedSavedAt && savedStart && savedEnd && ((requestedStart && requestedStart !== savedStart) || (requestedEnd && requestedEnd !== savedEnd))) {
      throw new ConflictError("This terminal already has a saved attendance period. Refresh Results to use the saved dates.");
    }
    if (!startDate || !endDate || startDate > endDate || addDaysBS(startDate, 0) !== startDate || addDaysBS(endDate, 0) !== endDate) {
      throw new BusinessRuleError("Enter a valid BS date range for this terminal");
    }
    const datesChanged = startDate !== savedStart || endDate !== savedEnd;
    if (datesChanged && ((yearStart && startDate < yearStart) || (yearEnd && endDate > yearEnd))) {
      throw new BusinessRuleError("Attendance dates must be within the academic year");
    }
    const overlap = await repository.findOverlappingAttendance(tx, examTypeId, sectionId, startDate, endDate, year.id);
    if (overlap) throw new ConflictError(`These dates overlap with ${overlap.examType.name}`);

    const savedAt = new Date();
    const studentCount = await saveExamAttendance(tx, exam, sectionId, startDate, endDate, savedAt);
    if (studentCount === 0) throw new BusinessRuleError("This section has no active students");
    const attendance = { attendanceStartDate: startDate, attendanceEndDate: endDate, attendanceSavedAt: savedAt };
    await repository.saveAttendancePeriod(tx, examTypeId, sectionId, attendance);
    return { studentCount, startDate, endDate, savedAt };
  }, { timeout: 30000 });
  return data;
}
