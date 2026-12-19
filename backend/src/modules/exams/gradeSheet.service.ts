import { BusinessRuleError } from "../../errors/BusinessRuleError";
import { verifySection } from "../schools/schoolScope";
import {
getGradeFromPercentage,
calculatePercentage,
calculateAnnualResult,
isMarkComplete,
calculateOverallGpaWeighted,
} from "./grading.service";
import { assertSectionOwnership } from "./resultStatus.service";
import type { AuthPayload } from "../auth/auth";
import * as repository from "./gradeSheet.repository";

export async function term(schoolId: string, actor: AuthPayload, query: Record<string, unknown>) {
  const { sectionId, examTypeId, academicYearId } = query;
  if (!sectionId || !examTypeId || !academicYearId) {
    throw new BusinessRuleError("sectionId, examTypeId, and academicYearId are required");
  }
  await verifySection(String(sectionId), schoolId);
  // W3b — a section's mark sheet belongs to its class teacher, not to every
  // teacher in the building.
  await assertSectionOwnership(actor.userId, actor.role, String(sectionId), "view this mark sheet");

  const section = await repository.findSection(sectionId);

  const students = await repository.listStudents(sectionId);

  const subjects = await repository.listSubjects(section.gradeId);

  const allMarks = await repository.listTermMarks(examTypeId, academicYearId, students.map((s) => s.id));

  const examType = await repository.findExam(examTypeId);

  const optionalEnrollments = await repository.listTermElectives(students.map((s) => s.id));
  const optionalByStudent = new Map<string, Set<string>>();
  for (const e of optionalEnrollments) {
    let set = optionalByStudent.get(e.studentId);
    if (!set) {
      set = new Set();
      optionalByStudent.set(e.studentId, set);
    }
    set.add(e.subjectId);
  }

  const rows = students.map((student) => {
    const takesOptional = optionalByStudent.get(student.id);
    const subjectResults = subjects.map((subject) => {
      const fullMarks = subject.fullTheoryMarks + subject.fullPracticalMarks;
      const mark = allMarks.find(
        (m) => m.studentId === student.id && m.subjectId === subject.id
      );
      // Absent falls through to the normal path — null marks read as 0, so the
      // subject counts toward the GPA below exactly as on the report card. The
      // cell itself prints "Ab".
      const obtained = mark ? (mark.theoryMarks || 0) + (mark.practicalMarks || 0) : 0;
      const pct = calculatePercentage(obtained, fullMarks);
      const gradeResult = getGradeFromPercentage(pct);

      return {
        subjectId: subject.id,
        obtained,
        fullMarks,
        creditHour: subject.creditHour,
        gpa: gradeResult.gpa,
        isAbsent: mark?.isAbsent ?? false,
        notEntered: !isMarkComplete(mark, subject.fullPracticalMarks),
        // Optional subject this student is not enrolled in (R7a). The column stays on
        // the sheet — it is class-wide — but the cell is not theirs and must not be
        // scored as a zero in their totals below.
        notTaken: subject.isOptional && !takesOptional?.has(subject.id),
      };
    });

    // Everything the student is actually assessed on. Absences stay in (they score 0
    // by decision R1); only an optional subject they do not take drops out.
    const counted = subjectResults.filter((s) => !s.notTaken);

    return {
      studentId: student.id,
      studentName: student.name,
      rollNo: student.rollNo,
      subjects: subjectResults,
      // Marks obtained over the subjects the student takes; an absent paper adds 0.
      totalObtained: parseFloat(counted.reduce((a, s) => a + s.obtained, 0).toFixed(1)),
      totalFullMarks: counted.reduce((a, s) => a + s.fullMarks, 0),
      // Credit-weighted, the report card's Grade Points Average (same subjects, same rule).
      gpa: calculateOverallGpaWeighted(counted.map((s) => ({ gpa: s.gpa, creditHour: s.creditHour }))),
      // Absent / not entered: the sheet shows "—" for the GPA, as the card does.
      incomplete: counted.some((s) => s.isAbsent || s.notEntered),
    };
  });

  return {
      gradeName: section.grade.name,
      sectionName: section.name,
      examType: examType.name,
      isFinal: false,
      subjects: subjects.map((s) => ({
        id: s.id,
        name: s.name,
        fullMarks: s.fullTheoryMarks + s.fullPracticalMarks,
      })),
      rows,
      totalStudents: rows.length,
    };
}

export async function final(schoolId: string, actor: AuthPayload, query: Record<string, unknown>) {
  const { sectionId, academicYearId } = query;
  if (!sectionId || !academicYearId) {
    throw new BusinessRuleError("sectionId and academicYearId are required");
  }
  await verifySection(String(sectionId), schoolId);
  // W3b — a section's mark sheet belongs to its class teacher, not to every
  // teacher in the building.
  await assertSectionOwnership(actor.userId, actor.role, String(sectionId), "view this mark sheet");

  const section = await repository.findSection(sectionId);

  if (section.grade.academicYearId !== String(academicYearId)) throw new BusinessRuleError("Section is not in this academic year");

  const students = await repository.listStudents(sectionId);

  const subjects = await repository.listSubjects(section.gradeId);

  const policies = await repository.listPolicies(section.gradeId, academicYearId);

  const studentIds = students.map((student) => student.id);
  const [allMarks, optionalEnrollments] = await Promise.all([
    repository.listYearMarks(academicYearId, studentIds),
    repository.listYearElectives(section.gradeId, studentIds),
  ]);
  const marksByStudent = new Map<string, typeof allMarks>();
  for (const mark of allMarks) {
    const marks = marksByStudent.get(mark.studentId);
    if (marks) marks.push(mark);
    else marksByStudent.set(mark.studentId, [mark]);
  }
  const optionalByStudent = new Map<string, Set<string>>();
  for (const { studentId, subjectId } of optionalEnrollments) {
    const electives = optionalByStudent.get(studentId);
    if (electives) electives.add(subjectId);
    else optionalByStudent.set(studentId, new Set([subjectId]));
  }

  const rows = students.map((student) => {
    const result = calculateAnnualResult(
      subjects,
      marksByStudent.get(student.id) ?? [],
      policies,
      optionalByStudent.get(student.id) ?? new Set(),
    );
    const bySubject = new Map(result.subjects.map((subject) => [subject.subjectId, subject]));
    return {
      studentId: student.id,
      studentName: student.name,
      rollNo: student.rollNo,
      subjects: subjects.map((subject) => {
        const graded = bySubject.get(subject.id);
        return {
          subjectId: subject.id,
          fullMarks: subject.fullTheoryMarks + subject.fullPracticalMarks,
          creditHour: subject.creditHour,
          weightedPercentage: graded?.weightedPercentage ?? null,
          gpa: graded?.gradePoint ?? null,
          isAbsent: graded?.isAbsent ?? false,
          notEntered: graded?.notEntered ?? false,
          notTaken: !graded,
        };
      }),
      gpa: result.overallGpa,
      incomplete: result.incomplete,
    };
  });

  return {
      gradeName: section.grade.name,
      sectionName: section.name,
      examType: "Final (Weighted)",
      isFinal: true,
      subjects: subjects.map((s) => ({
        id: s.id,
        name: s.name,
        fullMarks: s.fullTheoryMarks + s.fullPracticalMarks,
      })),
      rows,
      totalStudents: rows.length,
    };
}
