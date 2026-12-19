import prisma from "../../../utils/prisma";
import { activeTeacherAssignment } from "../../users/teacherAssignmentScope";

export function findGradeOfSection(sectionId: string) {
  return prisma.section.findUniqueOrThrow({
    where: { id: sectionId },
    select: { gradeId: true },
  });
}

export function listActiveStudents(sectionId: string) {
  return prisma.student.findMany({
    where: { sectionId, isActive: true },
    select: { id: true, name: true, rollNo: true },
    orderBy: { rollNo: "asc" },
  });
}

export function listSubjects(gradeId: string) {
  return prisma.subject.findMany({
    where: { gradeId: gradeId },
    select: { id: true, name: true, isOptional: true, fullPracticalMarks: true },
    orderBy: { displayOrder: "asc" },
  });
}

export function listMarks(examTypeId: string, sectionId: string) {
  return prisma.mark.findMany({
    where: { examTypeId, student: { sectionId } },
    select: { studentId: true, subjectId: true, theoryMarks: true, practicalMarks: true, isAbsent: true },
  });
}

export function listEnrollments(sectionId: string) {
  return prisma.studentOptionalSubject.findMany({
    where: { student: { sectionId } },
    select: { studentId: true, subjectId: true },
  });
}

export function findClassTeacher(teacherId: string, sectionId: string) {
  return prisma.teacherAssignment.findFirst({
    where: { teacherId, sectionId, isClassTeacher: true, ...activeTeacherAssignment() },
    select: { id: true },
  });
}

export function findTeacher(userId: string) {
  return prisma.user.findUnique({ where: { id: userId }, select: { teacherId: true } });
}
