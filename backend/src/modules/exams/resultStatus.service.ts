import prisma from "../../utils/prisma";
import { AppError } from "../../errors/errorHandler";
import { isMarkComplete } from "./grading.service";
import { activeTeacherAssignment } from "../users/teacherAssignmentScope";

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
  const section = await prisma.section.findUniqueOrThrow({
    where: { id: sectionId },
    select: { gradeId: true },
  });

  const [students, subjects, marks, optionalEnrolments] = await Promise.all([
    prisma.student.findMany({
      where: { sectionId, isActive: true },
      select: { id: true, name: true, rollNo: true },
      orderBy: { rollNo: "asc" },
    }),
    prisma.subject.findMany({
      where: { gradeId: section.gradeId },
      select: { id: true, name: true, isOptional: true, fullPracticalMarks: true },
      orderBy: { displayOrder: "asc" },
    }),
    prisma.mark.findMany({
      where: { examTypeId, student: { sectionId } },
      select: { studentId: true, subjectId: true, theoryMarks: true, practicalMarks: true, isAbsent: true },
    }),
    prisma.studentOptionalSubject.findMany({
      where: { student: { sectionId } },
      select: { studentId: true, subjectId: true },
    }),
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
  const assignment = await prisma.teacherAssignment.findFirst({
    where: { teacherId, sectionId, isClassTeacher: true, ...activeTeacherAssignment() },
    select: { id: true },
  });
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
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { teacherId: true } });
  if (!user?.teacherId) throw new AppError("Teacher record not found", 403);
  if (!(await isClassTeacherOf(user.teacherId, sectionId))) {
    throw new AppError(`Only this section's class teacher can ${what}`, 403);
  }
}
