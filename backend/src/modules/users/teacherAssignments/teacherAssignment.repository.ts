import { Prisma } from "@prisma/client";
import prisma from "../../../utils/prisma";
import { activeTeacherAssignment } from "../teacherAssignmentScope";
import type { TeacherAssignmentQuery } from "./teacherAssignment.validation";

const assignmentOrder: Prisma.TeacherAssignmentOrderByWithRelationInput[] = [
  { section: { grade: { displayOrder: "asc" } } },
  { section: { name: "asc" } },
];

function scopedAssignment(schoolId: string, id: string) {
  return { id, section: { grade: { academicYear: { schoolId } } } };
}

export function list(schoolId: string, { teacherId, sectionId, gradeId }: TeacherAssignmentQuery) {
  return prisma.teacherAssignment.findMany({
    where: {
      teacherId,
      sectionId,
      teacher: { schoolId },
      section: { gradeId, grade: { academicYear: { schoolId } } },
      ...activeTeacherAssignment(),
    },
    include: {
      teacher: { select: { id: true, name: true, nameNp: true, phone: true, email: true } },
      section: { include: { grade: { select: { id: true, name: true } } } },
      subject: { select: { id: true, name: true, nameNp: true } },
    },
    orderBy: assignmentOrder,
  });
}

export async function findLinkedTeacherId(userId: string) {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { teacherId: true } });
  return user?.teacherId;
}

export function listForTeacher(schoolId: string, teacherId: string) {
  return prisma.teacherAssignment.findMany({
    where: {
      teacherId,
      teacher: { schoolId },
      section: { grade: { academicYear: { schoolId } } },
      ...activeTeacherAssignment(),
    },
    include: {
      section: { include: { grade: { select: { id: true, name: true, academicYearId: true } } } },
      subject: { select: { id: true, name: true, nameNp: true, fullTheoryMarks: true, fullPracticalMarks: true } },
    },
    orderBy: assignmentOrder,
  });
}

export function findSectionClassTeacher(sectionId: string) {
  return prisma.teacherAssignment.findFirst({
    where: { sectionId, isClassTeacher: true },
    select: { teacherId: true },
  });
}

export function findSubjectAssignment(teacherId: string, sectionId: string, subjectId: string) {
  return prisma.teacherAssignment.findFirst({
    where: { teacherId, sectionId, subjectId },
    select: { id: true },
  });
}

export function create(schoolId: string, {
  teacherId, sectionId, subjectId, isClassTeacher, isTemporary, expiresAt,
}: {
  teacherId: string;
  sectionId: string;
  subjectId: string | null;
  isClassTeacher: boolean;
  isTemporary: boolean;
  expiresAt: Date | null;
}) {
  return prisma.teacherAssignment.create({
    data: {
      teacher: { connect: { id: teacherId, schoolId } },
      section: { connect: { id: sectionId, grade: { academicYear: { schoolId } } } },
      subject: subjectId ? { connect: { id: subjectId, grade: { sections: { some: { id: sectionId } } } } } : undefined,
      isClassTeacher,
      isTemporary,
      expiresAt,
    },
    include: {
      teacher: { select: { name: true } },
      section: { include: { grade: { select: { name: true } } } },
      subject: { select: { name: true } },
    },
  });
}

// The existing scoped relation connects and database constraints apply to every row.
// A single transaction means a failed subject grant cannot leave behind class access.
export function createClassWithSubjects(schoolId: string, input: {
  teacherId: string;
  sectionId: string;
  isTemporary: boolean;
  expiresAt: Date | null;
}, subjectIds: string[]) {
  return prisma.$transaction([
    create(schoolId, { ...input, subjectId: null, isClassTeacher: true }),
    ...subjectIds.map(subjectId => create(schoolId, { ...input, subjectId, isClassTeacher: false })),
  ]);
}

// All grants are explicit subject-only rows, committed or rolled back together.
export function createSubjects(schoolId: string, input: {
  teacherId: string;
  sectionId: string;
  isTemporary: boolean;
  expiresAt: Date | null;
}, subjectIds: string[]) {
  return prisma.$transaction(subjectIds.map(subjectId => create(schoolId, { ...input, subjectId, isClassTeacher: false })));
}

export function findAnySubjectAssignment(teacherId: string, sectionId: string, subjectIds: string[]) {
  return prisma.teacherAssignment.findFirst({
    where: { teacherId, sectionId, subjectId: { in: subjectIds } },
    select: { id: true },
  });
}

export function isUniqueConstraintError(error: unknown) {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
}

export function find(schoolId: string, id: string) {
  return prisma.teacherAssignment.findUnique({ where: scopedAssignment(schoolId, id) });
}

export function remove(schoolId: string, id: string, temporaryOnly = false) {
  return prisma.teacherAssignment.delete({
    where: { ...scopedAssignment(schoolId, id), isTemporary: temporaryOnly ? true : undefined },
  });
}
