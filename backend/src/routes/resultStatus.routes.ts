import { Router } from "express";
import { z } from "zod";
import prisma from "../utils/prisma";
import { authenticate, authorize, getSchoolId } from "../middleware/auth";
import { AppError } from "../middleware/errorHandler";
import { verifySection, verifyExamType, verifyAcademicYear, verifyExamTypeInYear } from "../utils/schoolScope";
import { getCompleteness, isClassTeacherOf } from "../services/resultStatus.service";
import { saveExamAttendance, suggestAttendancePeriod } from "../services/examAttendance.service";
import { addDaysBS } from "../services/bsRange.service";

const router = Router();

async function teacherIdOf(userId: string): Promise<string | null> {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { teacherId: true } });
  return user?.teacherId ?? null;
}

/**
 * A TEACHER may act on a section only if they are its class teacher. ADMIN is
 * allowed to manage marks readiness when a class teacher is away.
 */
async function assertMayMarkReady(userId: string, role: string, sectionId: string, action = "mark its results complete"): Promise<string | null> {
  if (role === "ADMIN") return null;
  const teacherId = await teacherIdOf(userId);
  if (!teacherId) throw new AppError("Teacher record not found", 403);
  if (!(await isClassTeacherOf(teacherId, sectionId))) {
    throw new AppError(`Only this section's class teacher can ${action}`, 403);
  }
  return teacherId;
}

async function examForSection(sectionId: string, examTypeId: string, schoolId: string) {
  const section = await verifySection(sectionId, schoolId);
  const grade = await prisma.grade.findUniqueOrThrow({
    where: { id: section.gradeId },
    include: { academicYear: true },
  });
  const exam = await verifyExamTypeInYear(examTypeId, grade.academicYearId);
  return { exam, year: grade.academicYear };
}

function readiness(row: { status: string; markedReadyAt: Date | null } | null) {
  if (row?.status === "PUBLISHED") return row.markedReadyAt ? "READY" : "DRAFT";
  return row?.status ?? "DRAFT";
}

// GET /api/result-status/section/:sectionId/:examTypeId
// Status plus exactly what is still missing — the running indicator during
// entry as well as the warning at the moment of marking complete (W1b).
router.get(
  "/section/:sectionId/:examTypeId",
  authenticate,
  authorize("ADMIN", "TEACHER"),
  async (req, res) => {
    const schoolId = getSchoolId(req);
    const { sectionId, examTypeId } = req.params;
    const { exam, year } = await examForSection(sectionId, examTypeId, schoolId);
    await assertMayMarkReady(req.user!.userId, req.user!.role, sectionId, "view its results status");

    const [row, completeness] = await Promise.all([
      prisma.examResultStatus.findUnique({
        where: { examTypeId_sectionId: { examTypeId, sectionId } },
        include: {
          markedReadyBy: { select: { name: true } },
        },
      }),
      getCompleteness(sectionId, examTypeId),
    ]);

    const attendance = row?.attendanceStartDate && row.attendanceEndDate && row.attendanceSavedAt
      ? { startDate: row.attendanceStartDate, endDate: row.attendanceEndDate, savedAt: row.attendanceSavedAt }
      : null;
    const suggestedAttendance = attendance ? null : await suggestAttendancePeriod(sectionId, exam, year.startDate, year.endDate);

    res.json({
      data: {
        status: readiness(row ?? null),
        markedReadyAt: row?.markedReadyAt ?? null,
        markedReadyBy: row?.markedReadyBy?.name ?? null,
        attendance,
        suggestedAttendance,
        completeness,
      },
    });
  }
);

// GET /api/result-status/overview?academicYearId=&examTypeId=
// Every section of one exam at a glance, so an admin doesn't have to open each
// one to find out who is holding things up (W1c).
router.get("/overview", authenticate, authorize("ADMIN"), async (req, res) => {
  const schoolId = getSchoolId(req);
  const schema = z.object({
    academicYearId: z.string().min(1),
    examTypeId: z.string().min(1),
  });
  const { academicYearId, examTypeId } = schema.parse(req.query);
  await verifyAcademicYear(academicYearId, schoolId);
  const examType = await verifyExamType(examTypeId, schoolId);
  if (examType.academicYearId !== academicYearId) {
    throw new AppError("Exam type not found for this academic year", 404);
  }

  const [grades, statuses, markCounts] = await Promise.all([
    prisma.grade.findMany({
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
    }),
    prisma.examResultStatus.findMany({
      where: { examTypeId, section: { grade: { academicYearId } } },
      include: { markedReadyBy: { select: { name: true } } },
    }),
    // One grouped count rather than a completeness pass per section: the
    // overview only needs "has entry started", and the detail endpoint above
    // is there for the section a admin actually opens.
    prisma.mark.groupBy({
      by: ["studentId"],
      where: { examTypeId, student: { section: { grade: { academicYearId } } } },
      _count: { _all: true },
    }),
  ]);

  const statusBySection = new Map(statuses.map((s) => [s.sectionId, s]));
  const studentsWithMarks = new Set(markCounts.map((m) => m.studentId));
  const sectionOfStudent = await prisma.student.findMany({
    where: { id: { in: [...studentsWithMarks] } },
    select: { id: true, sectionId: true },
  });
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

  res.json({ data });
});

// POST /api/result-status/ready — class teacher marks a section's exam complete (W1a)
router.post("/ready", authenticate, authorize("ADMIN", "TEACHER"), async (req, res) => {
  const schema = z.object({
    sectionId: z.string().min(1),
    examTypeId: z.string().min(1),
  });
  const { sectionId, examTypeId } = schema.parse(req.body);
  const schoolId = getSchoolId(req);
  await examForSection(sectionId, examTypeId, schoolId);

  const teacherId = await assertMayMarkReady(req.user!.userId, req.user!.role, sectionId);

  const existing = await prisma.examResultStatus.findUnique({
    where: { examTypeId_sectionId: { examTypeId, sectionId } },
    select: { status: true },
  });

  await prisma.examResultStatus.upsert({
    where: { examTypeId_sectionId: { examTypeId, sectionId } },
    update: { status: existing?.status === "PUBLISHED" ? "PUBLISHED" : "READY", markedReadyById: teacherId, markedReadyAt: new Date() },
    create: {
      examTypeId,
      sectionId,
      status: "READY",
      markedReadyById: teacherId,
      markedReadyAt: new Date(),
    },
  });

  // Reported back rather than blocked on: the teacher has already seen this
  // list and chosen to proceed, and the admin publishing later should see the
  // same figure.
  const completeness = await getCompleteness(sectionId, examTypeId);
  res.json({ data: { status: "READY", missingCount: completeness.missingCount } });
});

// POST /api/result-status/reopen — back to DRAFT while entry is still going
router.post("/reopen", authenticate, authorize("ADMIN", "TEACHER"), async (req, res) => {
  const schema = z.object({
    sectionId: z.string().min(1),
    examTypeId: z.string().min(1),
  });
  const { sectionId, examTypeId } = schema.parse(req.body);
  const schoolId = getSchoolId(req);
  await examForSection(sectionId, examTypeId, schoolId);
  await assertMayMarkReady(req.user!.userId, req.user!.role, sectionId);

  const existing = await prisma.examResultStatus.findUnique({
    where: { examTypeId_sectionId: { examTypeId, sectionId } },
    select: { status: true },
  });

  await prisma.examResultStatus.upsert({
    where: { examTypeId_sectionId: { examTypeId, sectionId } },
    update: { status: existing?.status === "PUBLISHED" ? "PUBLISHED" : "DRAFT", markedReadyById: null, markedReadyAt: null },
    create: { examTypeId, sectionId, status: "DRAFT" },
  });

  res.json({ data: { status: "DRAFT" } });
});

// POST /api/result-status/attendance — save or refresh a terminal's attendance.
router.post("/attendance", authenticate, authorize("TEACHER"), async (req, res) => {
  const schema = z.object({
    sectionId: z.string().min(1),
    examTypeId: z.string().min(1),
    startDate: z.string().regex(/^\d{4}\/\d{2}\/\d{2}$/).optional(),
    endDate: z.string().regex(/^\d{4}\/\d{2}\/\d{2}$/).optional(),
  });
  const { sectionId, examTypeId, startDate: requestedStart, endDate: requestedEnd } = schema.parse(req.body);
  const { exam, year } = await examForSection(sectionId, examTypeId, getSchoolId(req));
  await assertMayMarkReady(req.user!.userId, req.user!.role, sectionId, "save its report-card attendance");

  const yearStart = year.startDate?.replace(/-/g, "/");
  const yearEnd = year.endDate?.replace(/-/g, "/");

  const data = await prisma.$transaction(async (tx) => {
    // Serialize period changes for this section, including across different exams.
    await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${`exam-attendance:${sectionId}`}, 0))`;
    const saved = await tx.examResultStatus.findUnique({
      where: { examTypeId_sectionId: { examTypeId, sectionId } },
      select: { attendanceStartDate: true, attendanceEndDate: true },
    });
    const savedStart = saved?.attendanceStartDate;
    const savedEnd = saved?.attendanceEndDate;
    const startDate = savedStart ?? requestedStart;
    const endDate = savedEnd ?? requestedEnd;
    if (savedStart && savedEnd && ((requestedStart && requestedStart !== savedStart) || (requestedEnd && requestedEnd !== savedEnd))) {
      throw new AppError("This terminal already has a saved attendance period. Refresh and update using its saved dates.", 409);
    }
    if (!startDate || !endDate || startDate > endDate || addDaysBS(startDate, 0) !== startDate || addDaysBS(endDate, 0) !== endDate) {
      throw new AppError("Enter a valid BS date range for this terminal", 400);
    }
    if ((!savedStart || !savedEnd) && ((yearStart && startDate < yearStart) || (yearEnd && endDate > yearEnd))) {
      throw new AppError("Attendance dates must be within the academic year", 400);
    }
    const overlap = await tx.examResultStatus.findFirst({
      where: {
        sectionId,
        examTypeId: { not: examTypeId },
        examType: { academicYearId: year.id },
        attendanceStartDate: { lte: endDate },
        attendanceEndDate: { gte: startDate },
      },
      select: { examType: { select: { name: true } } },
    });
    if (overlap) throw new AppError(`These dates overlap with ${overlap.examType.name}`, 409);

    const savedAt = new Date();
    const studentCount = await saveExamAttendance(tx, exam, sectionId, startDate, endDate, savedAt);
    if (studentCount === 0) throw new AppError("This section has no active students", 400);
    const attendance = { attendanceStartDate: startDate, attendanceEndDate: endDate, attendanceSavedAt: savedAt };
    await tx.examResultStatus.upsert({
      where: { examTypeId_sectionId: { examTypeId, sectionId } },
      create: { examTypeId, sectionId, ...attendance },
      update: attendance,
    });
    return { studentCount, startDate, endDate, savedAt };
  }, { timeout: 30000 });
  res.json({ data });
});

export default router;
