import * as repository from "./resultCompleteness.repository";
import { ForbiddenError } from "../../../errors/ForbiddenError";
import { isMarkComplete } from "../grading/grading.service";
import { activeTeacherAssignment } from "../../users/teacherAssignmentScope";

export type Completeness = {
  totalStudents: number;
  totalSubjects: number;
  /** Subjects where every student who takes the subject has a mark row. */
  subjectsComplete: number;
  missingCount: number;
  bySubject: {
    subjectId: string;
    subjectName: string;
    isOptional: boolean;
    expected: number;
    entered: number;
    missingStudents: { id: string; name: string; rollNo: number | null }[];
  }[];
};

/**
 * What is missing, named specifically (W1b). This is a soft gate: the class
 * teacher is shown exactly which cells are empty and may proceed anyway,
 * because some gaps are legitimate — a student who transferred in after the
 * exam, an elective nobody in the section takes. A hard block would break on
 * those and grow an override, which is more machinery than just reporting
 * honestly and trusting the person who knows the class.
 */
export async function getCompleteness(
  sectionId: string,
  examTypeId: string
): Promise<Completeness> {
  const section = await repository.findGradeOfSection(sectionId);

  const [students, subjects, marks, optionalEnrolments] = await Promise.all([
    repository.listActiveStudents(sectionId),
    repository.listSubjects(section.gradeId),
    repository.listMarks(examTypeId, sectionId),
    repository.listEnrollments(sectionId),
  ]);

  const entered = new Map(marks.map((m) => [`${m.studentId}::${m.subjectId}`, m]));
  const enrolled = new Set(optionalEnrolments.map((e) => `${e.studentId}::${e.subjectId}`));

  let missingCount = 0;
  let subjectsComplete = 0;

  const bySubject = subjects.map((subject) => {
    // An elective counts only for the students who take it (R7a/R7b) —
    // otherwise every optional subject would look permanently incomplete.
    const takers = subject.isOptional
      ? students.filter((s) => enrolled.has(`${s.id}::${subject.id}`))
      : students;

    const missingStudents = takers.filter((s) =>
      !isMarkComplete(entered.get(`${s.id}::${subject.id}`), subject.fullPracticalMarks));
    missingCount += missingStudents.length;
    if (missingStudents.length === 0 && takers.length > 0) subjectsComplete++;

    return {
      subjectId: subject.id,
      subjectName: subject.name,
      isOptional: subject.isOptional,
      expected: takers.length,
      entered: takers.length - missingStudents.length,
      missingStudents,
    };
  });

  return {
    totalStudents: students.length,
    totalSubjects: subjects.length,
    subjectsComplete,
    missingCount,
    bySubject,
  };
}

/** Is this teacher the class teacher of this section? (W1a) */
export async function isClassTeacherOf(teacherId: string, sectionId: string): Promise<boolean> {
  const assignment = await repository.findClassTeacher(teacherId, sectionId);
  return assignment !== null;
}

/**
 * Gate a section-scoped teacher action on being *that section's* class teacher
 * (W3b). ADMIN passes through — the declutter removes admin's duplicate
 * screens, not admin's authority over their own school's data.
 *
 * Before this, `authorize("ADMIN", "TEACHER")` was the whole check on grade
 * sheets and observation grading, so any teacher in the building could pull up
 * or grade any section's marks. That is the narrower half of **S7**.
 */
export async function assertSectionOwnership(
  userId: string,
  role: string,
  sectionId: string,
  what: string
): Promise<void> {
  if (role !== "TEACHER") return;
  const user = await repository.findTeacher(userId);
  if (!user?.teacherId) throw new ForbiddenError("Teacher record not found");
  if (!(await isClassTeacherOf(user.teacherId, sectionId))) {
    throw new ForbiddenError(`Only this section's class teacher can ${what}`);
  }
}
