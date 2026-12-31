import type { Prisma } from "@prisma/client";
import prisma from "../../../utils/prisma";
import { profileFieldSelection } from "./studentProfileFields";
import type { AssignRolls, BulkStudents, CreateStudent, UpdateStudent } from "./student.validation";

function scopedStudent(schoolId: string, id: string) {
  return { id, archivedAt: null, section: { grade: { academicYear: { schoolId } } } };
}

function scopedSection(schoolId: string, id: string) {
  return { id, grade: { academicYear: { schoolId } } };
}

export function findStudentSection(studentId: string) {
  return prisma.student.findUnique({ where: { id: studentId, archivedAt: null }, select: { sectionId: true } });
}

export async function findTeacherId(userId: string) {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { teacherId: true } });
  return user?.teacherId ?? null;
}

export async function hasAssignment(teacherId: string, sectionId: string, classTeacherOnly = false) {
  return !!await prisma.teacherAssignment.findFirst({
    where: { teacherId, sectionId, isClassTeacher: classTeacherOnly ? true : undefined },
    select: { id: true },
  });
}

export async function listAssignedSectionIds(teacherId: string) {
  const assignments = await prisma.teacherAssignment.findMany({ where: { teacherId }, select: { sectionId: true } });
  return assignments.map(assignment => assignment.sectionId);
}

export function findSubject(schoolId: string, id: string) {
  return prisma.subject.findUniqueOrThrow({
    where: { id, grade: { academicYear: { schoolId } } },
    select: { isOptional: true },
  });
}

type RosterFilters = {
  sectionId?: string;
  allowedSections?: string[];
  gradeId?: string;
  search?: string;
  electiveId?: string;
  deactivated: boolean;
  includeProfileFields: boolean;
};

export function list(schoolId: string, filters: RosterFilters, page: number, limit: number) {
  const { sectionId, allowedSections, gradeId, search, electiveId, deactivated, includeProfileFields } = filters;
  const where: Prisma.StudentWhereInput = {
    isActive: !deactivated, archivedAt: null,
    section: { gradeId, grade: { academicYear: { schoolId } } },
    name: search ? { contains: search, mode: "insensitive" } : undefined,
    sectionId: allowedSections ? { in: allowedSections } : sectionId,
    optionalSubjects: electiveId ? { some: { subjectId: electiveId } } : undefined,
  };
  // Keep photos out of the roster because older rows can contain large data URIs.
  return Promise.all([
    prisma.student.findMany({
      where,
      orderBy: { rollNo: "asc" },
      skip: (page - 1) * limit,
      take: limit,
      select: {
        id: true, name: true, nameNp: true, dateOfBirth: true, rollNo: true, symbolNumber: true,
        gender: true, fatherName: true, motherName: true, guardianName: true, guardianPhone: true,
        ...profileFieldSelection(includeProfileFields),
        address: true, sectionId: true, isActive: true, status: true, createdAt: true, updatedAt: true,
        section: { include: { grade: { select: { name: true } } } },
      },
    }),
    prisma.student.count({ where }),
  ]);
}

export function findDetail(schoolId: string, id: string) {
  return prisma.student.findUniqueOrThrow({
    where: scopedStudent(schoolId, id),
    include: {
      section: { include: { grade: true } },
      marks: { include: { subject: true, examType: true } },
      attendances: true,
      results: true,
    },
  });
}

export function find(schoolId: string, id: string) {
  return prisma.student.findUniqueOrThrow({ where: scopedStudent(schoolId, id) });
}

export function findPlacement(schoolId: string, id: string) {
  return prisma.student.findUniqueOrThrow({
    where: scopedStudent(schoolId, id),
    select: { id: true, sectionId: true, section: { select: { gradeId: true } } },
  });
}

export function listOptionalSubjects(gradeId: string, studentId: string) {
  return Promise.all([
    prisma.subject.findMany({
      where: { gradeId, isOptional: true }, orderBy: { displayOrder: "asc" },
      select: { id: true, name: true, nameNp: true },
    }),
    prisma.studentOptionalSubject.findMany({ where: { studentId }, select: { subjectId: true } }),
  ]);
}

export function countOptionalSubjects(gradeId: string, subjectIds: string[]) {
  return prisma.subject.count({ where: { id: { in: subjectIds }, gradeId, isOptional: true } });
}

export function replaceOptionalSubjects(studentId: string, gradeId: string, subjectIds: string[]) {
  return prisma.$transaction([
    prisma.studentOptionalSubject.deleteMany({ where: { studentId, subject: { gradeId } } }),
    prisma.studentOptionalSubject.createMany({
      data: subjectIds.map(subjectId => ({ studentId, subjectId })), skipDuplicates: true,
    }),
  ]);
}

export function findSection(schoolId: string, id: string) {
  return prisma.section.findUniqueOrThrow({
    where: scopedSection(schoolId, id),
    include: { grade: true },
  });
}

function createData(schoolId: string, { name, sectionId, ...fields }: CreateStudent): Prisma.StudentCreateInput {
  return { ...fields, name, section: { connect: scopedSection(schoolId, sectionId) } };
}

export function create(schoolId: string, input: CreateStudent) {
  return prisma.student.create({ data: createData(schoolId, input) });
}

export function recordAdmission(data: Prisma.AdmissionUncheckedCreateInput) {
  return prisma.admission.create({ data });
}

export function createBulk(schoolId: string, input: BulkStudents) {
  return prisma.$transaction(async tx => {
    const rows = [];
    for (const student of input.students) {
      rows.push(await tx.student.create({ data: createData(schoolId, {
        ...student, sectionId: input.sectionId, isActive: student.isActive ?? true,
      }) }));
    }
    return rows;
  }, { timeout: 30_000, maxWait: 10_000 });
}

export function update(schoolId: string, id: string, input: Omit<UpdateStudent, "photo"> & { photo?: string | null }) {
  const { sectionId, ...fields } = input;
  return prisma.student.update({
    where: scopedStudent(schoolId, id),
    data: { ...fields, section: sectionId ? { connect: scopedSection(schoolId, sectionId) } : undefined },
  });
}

export function listInSection(sectionId: string, studentIds: string[]) {
  return prisma.student.findMany({ where: { id: { in: studentIds }, sectionId, archivedAt: null }, select: { id: true, name: true } });
}

export function findOtherRollHolders(sectionId: string, assignedIds: string[], rolls: number[]) {
  return prisma.student.findMany({
    where: { sectionId, id: { notIn: assignedIds }, rollNo: { in: rolls } },
    select: { id: true, name: true, rollNo: true, isActive: true },
  });
}

export function assignRolls(sectionId: string, assignments: AssignRolls["assignments"], clearedIds: string[]) {
  return prisma.$transaction([
    prisma.student.updateMany({ where: { id: { in: clearedIds }, sectionId, archivedAt: null }, data: { rollNo: null } }),
    ...assignments.map(({ studentId, rollNo }) =>
      prisma.student.update({ where: { id: studentId, sectionId, archivedAt: null }, data: { rollNo } }),
    ),
  ]);
}

export async function deleteImpact(studentId: string) {
  const [marks, attendanceDays, payments] = await Promise.all([
    prisma.mark.count({ where: { studentId } }),
    prisma.dailyAttendance.count({ where: { studentId } }),
    prisma.feePayment.aggregate({ where: { studentId }, _count: true, _sum: { amount: true } }),
  ]);
  return { marks, attendanceDays, feePayments: payments._count, feeAmount: payments._sum.amount ?? 0 };
}

export function inTransaction<T>(run: (tx: Prisma.TransactionClient) => Promise<T>) {
  return prisma.$transaction(run);
}

export function findForDeletion(tx: Prisma.TransactionClient, schoolId: string, id: string) {
  return tx.student.findUniqueOrThrow({
    where: scopedStudent(schoolId, id),
    select: { id: true, name: true, isActive: true, photo: true },
  });
}

export function countPayments(tx: Prisma.TransactionClient, studentId: string) {
  return tx.feePayment.count({ where: { studentId } });
}

export function countParentPaymentProofs(tx: Prisma.TransactionClient, schoolId:string, studentId:string) { return tx.parentPaymentProof.count({where:{schoolId,studentId}}); }

export async function remove(tx: Prisma.TransactionClient, schoolId: string, id: string) {
  await tx.user.deleteMany({ where: { studentId: id } });
  await tx.student.delete({ where: scopedStudent(schoolId, id) });
}
