import { Router } from "express";
import { z } from "zod";
import prisma from "../utils/prisma";
import { authenticate, authorize, getSchoolId } from "../middleware/auth";
import { AppError } from "../middleware/errorHandler";
import { verifyGrade, verifyStudent } from "../utils/schoolScope";
import { verifyStudentAccess } from "../utils/studentAccess";
import { buildTermReportData, buildFinalReportData, serializeReport } from "../services/reportCard.service";
const router = Router();

router.get("/reprint-students", authenticate, authorize("ADMIN"), async (req, res) => {
  const { gradeId, sectionId } = z.object({
    gradeId: z.string().min(1),
    sectionId: z.string().min(1).optional(),
  }).parse(req.query);
  const schoolId = getSchoolId(req);
  const grade = await verifyGrade(gradeId, schoolId);
  const { academicYearId } = grade;
  const studentSelect = { id: true, name: true, rollNo: true, sectionId: true } as const;

  if (sectionId) {
    const section = await prisma.section.findFirst({ where: { id: sectionId, gradeId }, select: { id: true } });
    if (!section) throw new AppError("Section not found for this grade", 404);
    const students = await prisma.student.findMany({
      where: {
        section: { grade: { academicYear: { schoolId } } },
        OR: [
          { sectionId },
          {
            NOT: { section: { grade: { academicYearId } } },
            historicalPlacements: { some: { sectionId, academicYearId } },
          },
        ],
      },
      select: {
        ...studentSelect,
        historicalPlacements: { where: { sectionId, academicYearId }, select: { rollNo: true } },
      },
      orderBy: { name: "asc" },
    });
    return res.json({ data: students.map((student) => ({
      id: student.id,
      name: student.name,
      rollNo: student.sectionId === sectionId ? student.rollNo : student.historicalPlacements[0]?.rollNo ?? null,
    })) });
  }

  // For older promotions we can often recover the grade from marks, but cannot infer a section.
  const fromYear = { academicYearId, examType: { academicYearId }, subject: { grade: { academicYearId } } };
  const candidates = await prisma.student.findMany({
    where: {
      section: { grade: { academicYear: { schoolId } } },
      NOT: { section: { grade: { academicYearId } } },
      historicalPlacements: { none: { academicYearId } },
      OR: [
        { marks: { some: { ...fromYear, subject: { gradeId } } } },
        { results: { some: { academicYearId, gradeId } } },
      ],
    },
    select: {
      id: true,
      name: true,
      marks: { where: fromYear, select: { subject: { select: { gradeId: true } } } },
      results: { where: { academicYearId }, select: { gradeId: true } },
    },
    orderBy: { name: "asc" },
  });
  res.json({ data: candidates.filter((student) => {
    const gradeIds = [...new Set(student.marks.map((mark) => mark.subject.gradeId))];
    return (student.results[0]?.gradeId ?? (gradeIds.length === 1 ? gradeIds[0] : null)) === gradeId;
  }).map(({ id, name }) => ({ id, name, rollNo: null })) });
});

// GET /api/reports/term/:studentId/:examTypeId
router.get("/term/:studentId/:examTypeId", authenticate, async (req, res) => {
  const schoolId = getSchoolId(req);
  const { studentId, examTypeId } = req.params;
  await Promise.all([
    verifyStudent(studentId, schoolId),
    verifyStudentAccess(req.user!.userId, req.user!.role, studentId),
  ]);

  const report = await buildTermReportData(studentId, examTypeId, schoolId);
  if (!report) throw new AppError("No marks found for this student and exam", 404);
  res.json({ data: serializeReport(report) });
});

// GET /api/reports/final/:studentId/:academicYearId
router.get("/final/:studentId/:academicYearId", authenticate, async (req, res) => {
  const schoolId = getSchoolId(req);
  const { studentId, academicYearId } = req.params;
  await Promise.all([
    verifyStudent(studentId, schoolId),
    verifyStudentAccess(req.user!.userId, req.user!.role, studentId),
  ]);

  const report = await buildFinalReportData(studentId, academicYearId, schoolId);
  if (!report) throw new AppError("No grading policy found for this grade", 404);
  res.json({ data: serializeReport(report) });
});

export default router;
