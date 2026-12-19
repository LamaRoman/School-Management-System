import prisma from "../../../utils/prisma";
import type { CreateSubject, UpdateSubject } from "./subject.validation";

function scopedSubject(schoolId: string, id: string) {
  return { id, grade: { academicYear: { schoolId } } };
}

function connectGrade(schoolId: string, id: string) {
  return { connect: { id, academicYear: { schoolId } } };
}

function createData(schoolId: string, { gradeId, name, fullTheoryMarks, ...fields }: CreateSubject) {
  return { ...fields, name, fullTheoryMarks, grade: connectGrade(schoolId, gradeId) };
}

export function list(schoolId: string, gradeId?: string) {
  return prisma.subject.findMany({
    where: { gradeId, grade: { academicYear: { schoolId } } },
    orderBy: { displayOrder: "asc" },
    include: { grade: { select: { name: true } } },
  });
}

export function find(schoolId: string, id: string) {
  return prisma.subject.findUnique({
    where: scopedSubject(schoolId, id),
    include: { grade: true },
  });
}

export function exists(schoolId: string, id: string) {
  return prisma.subject.findUnique({ where: scopedSubject(schoolId, id), select: { id: true } });
}

export function create(schoolId: string, input: CreateSubject) {
  return prisma.subject.create({ data: createData(schoolId, input) });
}

export function createBulk(schoolId: string, inputs: CreateSubject[]) {
  return prisma.$transaction(inputs.map(input => prisma.subject.create({ data: createData(schoolId, input) })));
}

export function update(schoolId: string, id: string, { gradeId, ...fields }: UpdateSubject) {
  return prisma.subject.update({
    where: scopedSubject(schoolId, id),
    data: { ...fields, grade: gradeId ? connectGrade(schoolId, gradeId) : undefined },
  });
}

export function remove(schoolId: string, id: string) {
  return prisma.subject.delete({ where: scopedSubject(schoolId, id) });
}
