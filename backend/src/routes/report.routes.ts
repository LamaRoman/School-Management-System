import { Router } from "express";
import { authenticate, getSchoolId } from "../middleware/auth";
import { AppError } from "../middleware/errorHandler";
import { verifyStudent } from "../utils/schoolScope";
import { verifyStudentAccess } from "../utils/studentAccess";
import { buildTermReportData, buildFinalReportData, serializeReport } from "../services/reportCard.service";
const router = Router();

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
