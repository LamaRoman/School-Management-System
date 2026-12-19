import type { Prisma } from "@prisma/client";
import { BusinessRuleError } from "../../errors/BusinessRuleError";
import { ForbiddenError } from "../../errors/ForbiddenError";
import { verifySection,verifySubject,verifyExamType,verifyAcademicYear,verifyStudent } from "../schools/schoolScope";
import type { AuthPayload } from "../auth/auth";
import type { z } from "zod";
import * as validation from "./mark.validation";
import * as repository from "./mark.repository";

export async function list(schoolId: string, query: Record<string, unknown>) {
  const { sectionId, subjectId, examTypeId, studentId } = query;
  if (sectionId) await verifySection(String(sectionId), schoolId);
  if (examTypeId) await verifyExamType(String(examTypeId), schoolId);
  if (studentId) await verifyStudent(String(studentId), schoolId);
  // Mandatory school scoping — always filter marks to this school
  const where: Prisma.MarkWhereInput = {
    student: { sectionId: sectionId ? String(sectionId) : undefined, section: { grade: { academicYear: { schoolId } } } },
    studentId: studentId ? String(studentId) : undefined,
    subjectId: subjectId ? String(subjectId) : undefined,
    examTypeId: examTypeId ? String(examTypeId) : undefined,
  };

  const marks = await repository.list(where);
  return marks;
}

export async function save(schoolId: string, actor: AuthPayload, body: z.infer<typeof validation.saveSchema>) {
  const { subjectId, examTypeId, academicYearId, marks } = body;

  await verifySubject(subjectId, schoolId);
  await verifyExamType(examTypeId, schoolId);
  await verifyAcademicYear(academicYearId, schoolId);

  // Validate marks don't exceed full marks
  const subject = await repository.findSubject(subjectId);

  // Verify every studentId actually belongs to this subject's grade in this
  // school. Without this, a teacher/admin could upsert marks for arbitrary
  // student ids — including students in another section or another school.
  const uniqueStudentIds = [...new Set(marks.map((m) => m.studentId))];
  const students = await repository.listStudentSections(subject.gradeId, schoolId, uniqueStudentIds);
  if (students.length !== uniqueStudentIds.length) {
    throw new BusinessRuleError("One or more students do not belong to this subject's class");
  }

  // For an OPTIONAL subject, belonging to the grade is not enough — the student has to
  // actually take it. A mark saved against a student who is not enrolled would be
  // ignored by every results calculation (R7a), so it would sit in the database looking
  // entered while never appearing on the report card. Reject it instead.
  if (subject.isOptional) {
    const enrolledCount = await repository.countElectives(subjectId, uniqueStudentIds);
    if (enrolledCount !== uniqueStudentIds.length) {
      throw new BusinessRuleError("One or more students are not enrolled in this optional subject. Assign it to them first.");
    }
  }

  for (const m of marks) {
    if (m.theoryMarks != null && m.theoryMarks > subject.fullTheoryMarks) {
      throw new BusinessRuleError(`Theory marks (${m.theoryMarks}) exceed full marks (${subject.fullTheoryMarks}) for student ${m.studentId}`);
    }
    if (m.practicalMarks != null && m.practicalMarks > subject.fullPracticalMarks) {
      throw new BusinessRuleError(`Practical marks (${m.practicalMarks}) exceed full marks (${subject.fullPracticalMarks}) for student ${m.studentId}`);
    }
  }

  const results = await repository.inTransaction(async tx => {
    if (actor.role === "TEACHER") {
      const user = await repository.findTeacher(tx, actor.userId);
      if (!user?.teacherId) throw new ForbiddenError("Teacher record not found");
      const sectionIds = [...new Set(students.map(student => student.sectionId))];
      const assignments = await repository.listTeacherAssignments(tx, user.teacherId, subjectId, sectionIds);
      if (assignments.length !== sectionIds.length) {
        throw new ForbiddenError("An active subject assignment is required for each section to save marks");
      }
    }

    const saved = [];
    for (const m of marks) {
      saved.push(await repository.upsertMark(tx, examTypeId, academicYearId, subjectId, m, subject.fullPracticalMarks));
    }
    return saved;
  }, { timeout: 15000 });

  return results;
}
