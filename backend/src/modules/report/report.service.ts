import { NotFoundError } from "../../errors/NotFoundError";
import { verifyGrade,verifyStudent } from "../schools/schoolScope";
import { verifyStudentAccess } from "../users/studentAccess";
import { buildTermReportData,buildFinalReportData,serializeReport } from "../exams/reportCards/reportCard.service";
import type { AuthPayload } from "../auth/auth";
import type { z } from "zod";
import * as validation from "./report.validation";
import * as repository from "./report.repository";
import { findSettings } from "../exams/reportCards/reportCardSettings.repository";

export async function listReprintStudents(schoolId: string, query: z.infer<typeof validation.listReprintStudentsSchema>) {
  const { gradeId, sectionId } = query;

  const grade = await verifyGrade(gradeId, schoolId);
  const { academicYearId } = grade;
  const studentSelect = { id: true, name: true, rollNo: true, sectionId: true } as const;

  if (sectionId) {
    const section = await repository.findSection(sectionId, gradeId);
    if (!section) throw new NotFoundError("Section not found for this grade");
    const students = await repository.listSectionStudents(schoolId, academicYearId, sectionId, studentSelect);
    return students.map((student) => ({
      id: student.id,
      name: student.name,
      rollNo: student.sectionId === sectionId ? student.rollNo : student.historicalPlacements[0]?.rollNo ?? null,
    }));
  }

  // For older promotions we can often recover the grade from marks, but cannot infer a section.
  const fromYear = { academicYearId, examType: { academicYearId }, subject: { grade: { academicYearId } } };
  const candidates = await repository.listHistoricalCandidates(schoolId, academicYearId, gradeId, fromYear);
  return candidates.filter((student) => {
    const gradeIds = [...new Set(student.marks.map((mark) => mark.subject.gradeId))];
    return (student.results[0]?.gradeId ?? (gradeIds.length === 1 ? gradeIds[0] : null)) === gradeId;
  }).map(({ id, name }) => ({ id, name, rollNo: null }));
}

export async function term(schoolId: string, actor: AuthPayload, params: { studentId: string; examTypeId: string }) {
  const { studentId, examTypeId } = params;
  await Promise.all([
    verifyStudent(studentId, schoolId),
    verifyStudentAccess(actor.userId, actor.role, studentId),
  ]);

  const report = await buildTermReportData(studentId, examTypeId, schoolId);
  if (!report) throw new NotFoundError("No marks found for this student and exam");
  return serializeReport(report);
}

export async function final(schoolId: string, actor: AuthPayload, params: { studentId: string; academicYearId: string }) {
  const { studentId, academicYearId } = params;
  await Promise.all([
    verifyStudent(studentId, schoolId),
    verifyStudentAccess(actor.userId, actor.role, studentId),
  ]);

  const [report, settings] = await Promise.all([buildFinalReportData(studentId, academicYearId, schoolId), findSettings(schoolId)]);
  if (!report) throw new NotFoundError("No grading policy found for this grade");
  return serializeReport(report, settings?.showPromotion ?? true);
}
