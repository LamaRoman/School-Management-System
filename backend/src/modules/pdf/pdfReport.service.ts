import { type AuthPayload, isRetiredLoginRole } from "../auth/auth";
import * as repository from "./pdfReport.repository";
import { AuthenticationError } from "../../errors/AuthenticationError";
import { NotFoundError } from "../../errors/NotFoundError";
import { verifyStudent, verifySection } from "../schools/schoolScope";
import { verifyStudentAccess, verifySectionTeacherAccess } from "../users/studentAccess";
import {
  generatePdf,
  buildReportCardHtml,
  buildBatchReportCardHtml,
  defaultColumnSettings,
} from "./pdf.service";
import type { ReportCardColumnSettings } from "./pdf.service";
import {
  PDF_LINK_TTL_SECONDS, parsePdfPath, signPdfLink, verifyPdfLink, mintShortAccessToken,
} from "./pdfLink.service";
import { loadTermReportBatch, buildTermReportData, buildFinalReportData } from "../exams/reportCards/reportCard.service";

// Helper: fetch column settings from DB
async function getColumnSettings(schoolId: string): Promise<ReportCardColumnSettings> {
  const settings = await repository.findColumnSettings(schoolId);
  if (!settings) return defaultColumnSettings;
  return {
    design: settings.design === "DESIGN_2" ? "DESIGN_2" : "DESIGN_1",
    showTheoryPrac: settings.showTheoryPrac,
    showGrade: settings.showGrade,
    showGpa: settings.showGpa,
    showAttendance: settings.showAttendance,
    showAnnualAttendance: settings.showAnnualAttendance,
    showRemarks: settings.showRemarks,
    showPromotion: settings.showPromotion,
    showNepaliName: settings.showNepaliName,
    logoPosition: (settings.logoPosition as "left" | "center" | "center-inline" | "right") || "center",
    logoSize: (settings.logoSize as "small" | "medium" | "large") || "medium",
  };
}

type ReportObservation = { categoryName: string; grade: string };

function recordedObservations(
  categories: { id: string; name: string }[],
  grades?: ReadonlyMap<string, string>,
): ReportObservation[] {
  return categories.flatMap(category => {
    const grade = grades?.get(category.id)?.trim();
    return grade ? [{ categoryName: category.name, grade }] : [];
  });
}

async function getObservations(studentId: string, examTypeId: string, gradeId: string): Promise<ReportObservation[]> {
  const ofStudentsGrade = { isActive: true, gradeId };
  const [categories, results] = await Promise.all([
    repository.findGradeCategories(ofStudentsGrade),
    repository.findStudentObservations(studentId, examTypeId, ofStudentsGrade),
  ]);
  return recordedObservations(categories, new Map(results.map(result => [result.categoryId, result.grade])));
}

// Fetch a class's categories and ratings together, then match them per student.
async function getObservationsBatch(
  studentIds: string[],
  examTypeId: string,
  gradeId: string
): Promise<Map<string, ReportObservation[]>> {
  const categories = await repository.listActiveCategories(gradeId);
  if (categories.length === 0) {
    return new Map();
  }

  const results = await repository.listClassObservations(studentIds, examTypeId, categories.map((c) => c.id));

  const byStudent = new Map<string, Map<string, string>>();
  for (const r of results) {
    let forStudent = byStudent.get(r.studentId);
    if (!forStudent) {
      forStudent = new Map();
      byStudent.set(r.studentId, forStudent);
    }
    forStudent.set(r.categoryId, r.grade);
  }

  return new Map(
    studentIds.map((id) => [
      id,
      recordedObservations(categories, byStudent.get(id)),
    ])
  );
}

export async function createLink(schoolId: string, actor: AuthPayload, input: unknown) {
  const { route, mode } = parsePdfPath(input);
  const [, kind, id1] = route.match(/^\/(term|final|class\/term|class\/final)\/([^/]+)\//)!;
  if (kind.startsWith("class")) {
    await verifySection(id1, schoolId);
    if (actor.role === "TEACHER") await verifySectionTeacherAccess(actor.userId, id1);
  } else {
    await verifyStudent(id1, schoolId);
    await verifyStudentAccess(actor.userId, actor.role, id1);
  }
  return { url: `/pdf/dl/${signPdfLink(actor.userId, route, mode, actor.sessionVersion)}`, expiresInSeconds: PDF_LINK_TTL_SECONDS };
}

export async function openLink(token: string) {
  const { userId, route, mode, sessionVersion } = verifyPdfLink(token);
  const user = await repository.findDownloadAccount(userId);
  if (!user?.isActive || isRetiredLoginRole(user.role) || user.sessionVersion !== sessionVersion) {
    throw new AuthenticationError("This download link is no longer valid.");
  }

  return { route, mode, accessToken: mintShortAccessToken(user) };
}

export async function term(schoolId: string, actor: AuthPayload, studentId: string, examTypeId: string, mode: "bw" | "color", preview: boolean) {
  await verifyStudent(studentId, schoolId);
  await verifyStudentAccess(actor.userId, actor.role, studentId);


  const [reportData, cols] = await Promise.all([
    buildTermReportData(studentId, examTypeId, schoolId),
    getColumnSettings(schoolId),
  ]);
  if (!reportData) throw new NotFoundError("No marks found for this student and exam");
  const obs = await getObservations(studentId, examTypeId, reportData._gradeId);
  const html = buildReportCardHtml(reportData, mode, cols, obs);
  if (preview) return { kind: "preview" as const, html, paperSize: reportData.paperSize };
  const pdfBuffer = await generatePdf({
    html,
    paperSize: reportData.paperSize as "A4" | "A5",
  });

  const filename = `${reportData.student.name.replace(/\s+/g, "_")}_${reportData.examType.replace(/\s+/g, "_")}_${reportData.academicYear}.pdf`;

  return { kind: "pdf" as const, pdfBuffer, filename };
}

export async function final(schoolId: string, actor: AuthPayload, studentId: string, academicYearId: string, mode: "bw" | "color", preview: boolean) {
  await verifyStudent(studentId, schoolId);
  await verifyStudentAccess(actor.userId, actor.role, studentId);


  const [reportData, cols] = await Promise.all([
    buildFinalReportData(studentId, academicYearId, schoolId),
    getColumnSettings(schoolId),
  ]);
  if (!reportData) throw new NotFoundError("No report data found for this student");
  const obs = reportData._examTypeId ? await getObservations(studentId, reportData._examTypeId, reportData._gradeId) : null;
  const html = buildReportCardHtml(reportData, mode, cols, obs);
  if (preview) return { kind: "preview" as const, html, paperSize: reportData.paperSize };
  const pdfBuffer = await generatePdf({
    html,
    paperSize: reportData.paperSize as "A4" | "A5",
  });

  const filename = `${reportData.student.name.replace(/\s+/g, "_")}_Final_${reportData.academicYear}.pdf`;

  return { kind: "pdf" as const, pdfBuffer, filename };
}

export async function classTerm(schoolId: string, actor: AuthPayload, sectionId: string, examTypeId: string, mode: "bw" | "color", preview: boolean) {
  await verifySection(sectionId, schoolId);
  if (actor.role === "TEACHER") await verifySectionTeacherAccess(actor.userId, sectionId);

  const students = await repository.listActiveStudents(sectionId);

  if (students.length === 0) throw new NotFoundError("No students found in this section");

  const section = await repository.findSection(sectionId);

  // Everything the whole class shares — exam type, academic year, school, the grade's
  // subjects — plus every student's marks, electives and attendance,
  // fetched once for the section rather than once per student (P3). What used to be
  // ~10 sequential queries per student, against a pool capped at 5, is now a fixed
  // handful regardless of class size.
  const [batch, observationsByStudent, cols] = await Promise.all([
    loadTermReportBatch(sectionId, examTypeId, schoolId),
    getObservationsBatch(students.map((s) => s.id), examTypeId, section.gradeId),
    getColumnSettings(schoolId),
  ]);
  const examType = batch.examType;

  const reportDataArray: any[] = [];
  for (const stu of students) {
    const data = await buildTermReportData(stu.id, examTypeId, schoolId, batch);
    if (data) {
      data._observations = observationsByStudent.get(stu.id) ?? null;
      reportDataArray.push(data);
    }
  }

  if (reportDataArray.length === 0) throw new NotFoundError("No marks found for any student");
  const html = buildBatchReportCardHtml(reportDataArray, mode, examType.paperSize as "A4" | "A5", cols);
  if (preview) return { kind: "preview" as const, html, paperSize: examType.paperSize as "A4" | "A5" };
  const pdfBuffer = await generatePdf({ html, paperSize: examType.paperSize as "A4" | "A5" });

  const sectionWithGrade = await repository.findSectionWithGrade(sectionId);

  const filename = `${sectionWithGrade.grade.name}_Section_${sectionWithGrade.name}_${examType.name.replace(/\s+/g, "_")}.pdf`;

  return { kind: "pdf" as const, pdfBuffer, filename };
}

export async function classFinal(schoolId: string, actor: AuthPayload, sectionId: string, academicYearId: string, mode: "bw" | "color", preview: boolean) {
  await verifySection(sectionId, schoolId);
  if (actor.role === "TEACHER") await verifySectionTeacherAccess(actor.userId, sectionId);

  const students = await repository.listActiveStudents(sectionId);

  if (students.length === 0) throw new NotFoundError("No students found in this section");

  const finalExamType = await repository.findFinalExam(academicYearId);
  const section = await repository.findSection(sectionId);

  // Observations and column settings are the same for every student here too.
  // The annual builder itself still fetches per student — see the note under P3.
  const [observationsByStudent, cols] = await Promise.all([
    getObservationsBatch(students.map((s) => s.id), finalExamType?.id || "", section.gradeId),
    getColumnSettings(schoolId),
  ]);

  const reportDataArray: any[] = [];
  for (const stu of students) {
    const data = await buildFinalReportData(stu.id, academicYearId, schoolId);
    if (data) {
      data._observations = observationsByStudent.get(stu.id) ?? null;
      reportDataArray.push(data);
    }
  }

  if (reportDataArray.length === 0) throw new NotFoundError("No report data found");

  const paperSize = (finalExamType?.paperSize as "A4" | "A5") || "A4";
  const html = buildBatchReportCardHtml(reportDataArray, mode, paperSize, cols);
  if (preview) return { kind: "preview" as const, html, paperSize: paperSize };
  const pdfBuffer = await generatePdf({ html, paperSize });

  const sectionWithGrade = await repository.findSectionWithGrade(sectionId);

  const academicYear = await repository.findAcademicYear(academicYearId);

  const filename = `${sectionWithGrade.grade.name}_Section_${sectionWithGrade.name}_Final_${academicYear.yearBS}.pdf`;

  return { kind: "pdf" as const, pdfBuffer, filename };
}
