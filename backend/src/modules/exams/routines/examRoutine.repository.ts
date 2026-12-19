import { Prisma } from "@prisma/client";
import prisma from "../../../utils/prisma";
import type { z } from "zod";
import type * as validation from "./examRoutine.validation";

export function findInSchool(id: string, schoolId: string) {
  return prisma.examRoutine.findFirst({
    where: { id, grade: { academicYear: { schoolId } } },
  });
}

export function listInSchool(schoolId: string, { examTypeId, gradeId }: { examTypeId?: string; gradeId?: string }) {
  return prisma.examRoutine.findMany({
    where: {
      examTypeId,
      gradeId,
      grade: { academicYear: { schoolId } },
      examType: { academicYear: { schoolId } },
      subject: { grade: { academicYear: { schoolId } } },
    },
    include: {
      subject: { select: { id: true, name: true, nameNp: true } },
      grade: { select: { id: true, name: true } },
      examType: { select: { id: true, name: true } },
    },
    orderBy: [{ examDate: "asc" }, { startTime: "asc" }],
  });
}

export function create(data: z.infer<typeof validation.createSchema>) {
  return prisma.examRoutine.create({
    data: {
      examTypeId: data.examTypeId,
      gradeId: data.gradeId,
      subjectId: data.subjectId,
      examDate: data.examDate,
      dayName: data.dayName || null,
      startTime: data.startTime || null,
      endTime: data.endTime || null,
    },
    include: {
      subject: { select: { id: true, name: true, nameNp: true } },
      grade: { select: { id: true, name: true } },
      examType: { select: { id: true, name: true } },
    },
  });
}

export async function replaceEntries(
  examTypeId: string,
  gradeId: string,
  entries: Omit<Prisma.ExamRoutineCreateManyInput, "examTypeId" | "gradeId">[],
) {
  const [, created] = await prisma.$transaction([
    prisma.examRoutine.deleteMany({ where: { examTypeId, gradeId } }),
    prisma.examRoutine.createMany({ data: entries.map(entry => ({ ...entry, examTypeId, gradeId })) }),
  ]);
  return created.count;
}

export function update(schoolId: string, id: string, data: z.infer<typeof validation.updateSchema>) {
  return prisma.examRoutine.update({
    where: { id, grade: { academicYear: { schoolId } } },
    data,
    include: {
      subject: { select: { id: true, name: true, nameNp: true } },
      grade: { select: { id: true, name: true } },
      examType: { select: { id: true, name: true } },
    },
  });
}

export function remove(schoolId: string, id: string) {
  return prisma.examRoutine.delete({ where: { id, grade: { academicYear: { schoolId } } } });
}

export function listSourceEntries(examTypeId: string, sourceGradeId: string) {
  return prisma.examRoutine.findMany({
    where: { examTypeId, gradeId: sourceGradeId },
    include: { subject: true },
  });
}

export function listTargetSubjects(targetGradeId: string) {
  return prisma.subject.findMany({
    where: { gradeId: targetGradeId },
  });
}
