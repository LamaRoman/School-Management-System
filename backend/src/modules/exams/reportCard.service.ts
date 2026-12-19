/**
 * The data behind a report card — one implementation for the printed PDF, its on-screen
 * preview and the staff JSON API (`/api/reports/...`), so they show the same
 * grade and GPA.
 *
 * The report card is the credit-hour / grade-point design (SEE/NEB style): each subject
 * prints its credit hours, a Theory and a Practical grade, a Final Grade and its Grade
 * Point; the Grade Points Average is weighted by credit hours.
 */
import prisma from "../../utils/prisma";
import {
  getGradeFromPercentage,
  calculatePercentage,
  calculateAnnualResult,
  isMarkComplete,
  calculateOverallGpaWeighted,
} from "./grading.service";
import { resolveReportPlacement, type ReportPlacement } from "./reportPlacement.service";
import { termAttendance, annualReportAttendance, cardAttendance, type Days } from "./examAttendance.service";

/** Include only the school fields printed on the report card. */
const CARD_SCHOOL_FIELDS = { name: true, nameNp: true, address: true, logo: true } as const;

export interface ReportSubject {
  subjectName: string;
  creditHour: number;
  theoryGrade: string;
  /** null for a theory-only subject (no practical component). */
  practicalGrade: string | null;
  finalGrade: string;
  gradePoint: number | null;
  isAbsent: boolean;
  /** No mark row yet — scores 0 like an absence but prints "—", not "Ab". */
  notEntered: boolean;
}

/**
 * Everything a term report needs that a *bulk* caller can fetch once for the whole
 * class instead of once per student.
 *
 * Printing a class set used to issue roughly ten queries per student — and four of
 * them (`examType`, `academicYear`, `school`, the grade's subjects) return the
 * identical row every time, because every student in the batch shares a section. The
 * rest are per-student but can be fetched for the whole roster in one query each.
 * That is the remainder of **P3**: a 40-student class went from ~400 sequential round
 * trips to a handful, on a connection pool capped at 5.
 *
 * Deliberately optional rather than a second builder function. A separate bulk path
 * would be a second copy of the composition logic below, and two copies drifting apart
 * is the exact failure **R7** just finished cleaning up.
 */
export interface TermReportBatch {
  examType: any;
  academicYear: any;
  school: any;
  gradeSubjects: any[];
  studentsById: Map<string, any>;
  marksByStudent: Map<string, any[]>;
  optionalByStudent: Map<string, Set<string>>;
  attendanceByStudent: Map<string, Days>;
  placement?: ReportPlacement;
}

/**
 * Gather one section's term-report data in a fixed number of queries, regardless of
 * class size. Pass the result to `buildTermReportData` for each student.
 */
export async function loadTermReportBatch(
  sectionId: string,
  examTypeId: string,
  schoolId: string
): Promise<TermReportBatch> {
  const [section, examType, school] = await Promise.all([
    prisma.section.findUniqueOrThrow({
      where: { id: sectionId },
      include: { grade: true },
    }),
    // S5 — same scoping as the single-student builder below.
    prisma.examType.findFirstOrThrow({ where: { id: examTypeId, academicYear: { schoolId } } }),
    prisma.school.findUnique({ where: { id: schoolId }, select: CARD_SCHOOL_FIELDS }),
  ]);

  const [academicYear, students, gradeSubjects] = await Promise.all([
    prisma.academicYear.findUniqueOrThrow({ where: { id: examType.academicYearId } }),
    prisma.student.findMany({
      where: { sectionId, isActive: true },
      include: { section: { include: { grade: true } } },
    }),
    prisma.subject.findMany({
      where: { gradeId: section.gradeId },
      orderBy: { displayOrder: "asc" },
    }),
  ]);

  const studentIds = students.map((s) => s.id);
  const [marks, optional, attendanceByStudent] = await Promise.all([
    prisma.mark.findMany({
      where: { studentId: { in: studentIds }, examTypeId, academicYearId: examType.academicYearId },
      include: { subject: true },
      orderBy: { subject: { displayOrder: "asc" } },
    }),
    prisma.studentOptionalSubject.findMany({
      where: { studentId: { in: studentIds } },
      select: { studentId: true, subjectId: true },
    }),
    termAttendance(studentIds, examType),
  ]);

  const marksByStudent = new Map<string, any[]>();
  for (const m of marks) {
    const list = marksByStudent.get(m.studentId);
    if (list) list.push(m);
    else marksByStudent.set(m.studentId, [m]);
  }

  const optionalByStudent = new Map<string, Set<string>>();
  for (const o of optional) {
    let set = optionalByStudent.get(o.studentId);
    if (!set) {
      set = new Set();
      optionalByStudent.set(o.studentId, set);
    }
    set.add(o.subjectId);
  }

  return {
    examType,
    academicYear,
    school,
    gradeSubjects,
    studentsById: new Map(students.map((s) => [s.id, s])),
    marksByStudent,
    optionalByStudent,
    attendanceByStudent,
  };
}

/**
 * The same shape as a class batch, for one student — in two rounds of parallel queries
 * rather than a dozen one after another. Each query is a network round trip to the
 * database, so for a single card the number of *rounds* is what the teacher waits on.
 */
async function loadStudentBatch(studentId: string, examTypeId: string, schoolId: string): Promise<TermReportBatch | null> {
  const [student, examType, marks, optional, school] = await Promise.all([
    prisma.student.findUniqueOrThrow({
      where: { id: studentId },
      include: { section: { include: { grade: true } } },
    }),
    // S5 — scoped to the school rather than looked up by bare id: an unguarded hole in a
    // boundary this codebase is otherwise rigorous about.
    prisma.examType.findFirstOrThrow({ where: { id: examTypeId, academicYear: { schoolId } } }),
    prisma.mark.findMany({
      where: { studentId, examTypeId },
      include: { subject: true },
      orderBy: { subject: { displayOrder: "asc" } },
    }),
    prisma.studentOptionalSubject.findMany({ where: { studentId }, select: { subjectId: true } }),
    prisma.school.findUnique({ where: { id: schoolId }, select: CARD_SCHOOL_FIELDS }),
  ]);
  const validMarks = marks.filter((mark) => mark.academicYearId === examType.academicYearId);
  const legacyResult = student.section.grade.academicYearId !== examType.academicYearId
    ? await prisma.consolidatedResult.findUnique({
        where: { studentId_academicYearId: { studentId, academicYearId: examType.academicYearId } },
        select: { gradeId: true },
      })
    : null;
  const placement = await resolveReportPlacement(
    studentId, examType.academicYearId, student, legacyResult?.gradeId, validMarks.map((mark) => mark.subject.gradeId),
  );
  if (!placement) return null;
  const [academicYear, gradeSubjects, attendanceByStudent] = await Promise.all([
    prisma.academicYear.findUniqueOrThrow({ where: { id: examType.academicYearId } }),
    prisma.subject.findMany({ where: { gradeId: placement.grade.id }, orderBy: { displayOrder: "asc" } }),
    termAttendance([studentId], examType),
  ]);
  return {
    examType,
    academicYear,
    school,
    gradeSubjects,
    studentsById: new Map([[studentId, student]]),
    marksByStudent: new Map([[studentId, validMarks]]),
    placement,
    optionalByStudent: new Map([[studentId, new Set(optional.map((o) => o.subjectId))]]),
    attendanceByStudent,
  };
}

/**
 * One student's term report. `batch` lets a bulk caller supply data already fetched for
 * the whole class; without it this loads the same data for the one student. Returns null
 * when the student has no marks for the exam.
 */
export async function buildTermReportData(
  studentId: string,
  examTypeId: string,
  schoolId: string,
  batch?: TermReportBatch
) {
  const b = batch ?? (await loadStudentBatch(studentId, examTypeId, schoolId));
  if (!b) return null;
  const student = b.studentsById.get(studentId);
  const marks = b.marksByStudent.get(studentId) ?? [];
  if (!student || marks.length === 0) return null;
  const { examType, academicYear, school } = b;

  // Every subject in the grade, not just the ones this student has a mark row for.
  // A subject whose marks have not been entered yet still counts as 0 toward the
  // GPA (R7), so it has to appear on the card — otherwise the printed rows do not
  // add up to the printed GPA, which is precisely the hand-checkability R4 was about.
  const markBySubjectId = new Map(marks.map((m: any) => [m.subjectId, m]));
  // A student missing from the map takes no electives — that is an answer, not a miss.
  const takesOptional = new Set(b.optionalByStudent.get(studentId));
  if (b.placement?.inferElectivesFromMarks) {
    for (const mark of marks) takesOptional.add(mark.subjectId);
  }
  const gradeSubjects = b.gradeSubjects.filter(
    // An optional subject appears on this card only if the student is enrolled in it
    // (R7a). Once it does appear it behaves like any other subject: a missing mark
    // means "not entered yet" and scores 0, rather than quietly vanishing.
    (subject: any) => !subject.isOptional || takesOptional.has(subject.id)
  );

  // Grade each component from its own full marks, then grade their combined percentage.
  const subjects: ReportSubject[] = gradeSubjects.map((subject: any) => {
    const m = markBySubjectId.get(subject.id);
    const hasPracticalComponent = subject.fullPracticalMarks > 0;
    // An absent subject deliberately falls through to the normal path below. Its marks
    // are null, so `|| 0` scores it 0%, which the scale grades as E / 0.8 — and that
    // grade point then counts toward the credit-weighted GPA like any other subject.
    //
    // Do NOT reintroduce a short-circuit returning gradePoint: null here.
    // calculateOverallGpaWeighted filters nulls, so a null drops the subject (and its
    // credit hours) out of the average entirely, so skipping an exam would raise a
    // student's GPA. The card prints "Ab" for the row and "—" for the GPA while any
    // paper is missing (pdf.service.ts), so the absence stays visible.
    const theoryResult = getGradeFromPercentage(
      calculatePercentage(m?.theoryMarks || 0, subject.fullTheoryMarks)
    );
    const practicalResult = hasPracticalComponent
      ? getGradeFromPercentage(calculatePercentage(m?.practicalMarks || 0, subject.fullPracticalMarks))
      : null;

    const fullMarks = subject.fullTheoryMarks + subject.fullPracticalMarks;
    const total = (m?.theoryMarks ?? 0) + (hasPracticalComponent ? m?.practicalMarks ?? 0 : 0);
    const finalResult = getGradeFromPercentage(calculatePercentage(total, fullMarks));

    return {
      subjectName: subject.name,
      creditHour: subject.creditHour,
      theoryGrade: theoryResult.grade,
      practicalGrade: practicalResult?.grade ?? null,
      finalGrade: finalResult.grade,
      gradePoint: finalResult.gpa,
      isAbsent: m?.isAbsent ?? false,
      notEntered: !isMarkComplete(m, subject.fullPracticalMarks),
    };
  });

  // That terminal’s saved attendance.
  const attendance = b.attendanceByStudent.get(studentId);

  return {
    _studentId: studentId,
    _gradeId: b.placement?.grade.id ?? student.section.gradeId,
    school: school || {},
    student: {
      name: student.name,
      className: b.placement?.grade.name ?? student.section.grade.name,
      section: b.placement ? b.placement.sectionName : student.section.name,
      rollNo: b.placement ? b.placement.rollNo : student.rollNo,
      dateOfBirth: student.dateOfBirth,
    },
    academicYear: academicYear.yearBS,
    examType: examType.name,
    paperSize: examType.paperSize,
    isTermReport: true,
    subjects,
    overallGpa: calculateOverallGpaWeighted(
      subjects.map((s) => ({ gpa: s.gradePoint, creditHour: s.creditHour }))
    ),
    // A paper absent or not yet entered: the GPA counts it as 0, so screens show "—" for it.
    incomplete: subjects.some((s) => s.isAbsent || s.notEntered),
    attendance: cardAttendance(attendance),
    _observations: null as any[] | null,
  };
}

/**
 * One student's annual report: each subject's terms combined with the grade's
 * GradingPolicy weightages, then graded once. Returns null when the grade has no policy.
 */
export async function buildFinalReportData(
  studentId: string,
  academicYearId: string,
  schoolId: string
) {
  // Two rounds of parallel queries, not one after another (see loadStudentBatch).
  const [student, academicYear, allMarks, school, consolidated, finalExamType, optional] = await Promise.all([
    prisma.student.findUniqueOrThrow({
      where: { id: studentId },
      include: { section: { include: { grade: true } } },
    }),
    prisma.academicYear.findFirstOrThrow({ where: { id: academicYearId, schoolId } }),
    prisma.mark.findMany({
      where: { studentId, academicYearId, examType: { academicYearId } },
      include: { subject: { select: { gradeId: true } } },
    }),
    prisma.school.findUnique({ where: { id: schoolId }, select: CARD_SCHOOL_FIELDS }),
    prisma.consolidatedResult.findUnique({
      where: { studentId_academicYearId: { studentId, academicYearId } },
    }),
    prisma.examType.findFirst({ where: { isFinal: true, academicYearId } }),
    prisma.studentOptionalSubject.findMany({ where: { studentId }, select: { subjectId: true } }),
  ]);
  const placement = await resolveReportPlacement(
    studentId, academicYearId, student, consolidated?.gradeId, allMarks.map((mark) => mark.subject.gradeId),
  );
  if (!placement) return null;
  const gradeId = placement.grade.id;
  const [policies, gradeSubjects] = await Promise.all([
    prisma.gradingPolicy.findMany({
      where: { gradeId, examType: { academicYearId } },
      include: { examType: true },
      orderBy: { examType: { displayOrder: "asc" } },
    }),
    prisma.subject.findMany({ where: { gradeId }, orderBy: { displayOrder: "asc" } }),
  ]);

  if (policies.length === 0) return null;
  const attendance = await annualReportAttendance(
    studentId,
    policies.filter(({ weightagePercent }) => weightagePercent > 0).map(({ examTypeId }) => examTypeId),
    finalExamType?.id,
  );

  const electives = new Set(optional.map(({ subjectId }) => subjectId));
  if (placement.inferElectivesFromMarks) {
    for (const mark of allMarks) electives.add(mark.subjectId);
  }
  const result = calculateAnnualResult(gradeSubjects, allMarks, policies, electives);

  return {
    _studentId: studentId,
    _gradeId: gradeId,
    _examTypeId: finalExamType?.id || "",
    school: school || {},
    student: {
      name: student.name,
      className: placement.grade.name,
      section: placement.sectionName,
      rollNo: placement.rollNo,
      dateOfBirth: student.dateOfBirth,
    },
    academicYear: academicYear.yearBS,
    examType: finalExamType?.name || "Final",
    paperSize: finalExamType?.paperSize || "A4",
    isTermReport: false,
    ...result,
    ...attendance,
    remarks: consolidated?.remarks,
    promoted: consolidated?.promoted,
    promotedTo: consolidated?.promotedTo,
    _observations: null as any[] | null,
  };
}

/** Serialize the report without internal fields. */
export function serializeReport(report: Record<string, any>) {
  return Object.fromEntries(Object.entries(report).filter(([k]) => !k.startsWith("_")));
}
