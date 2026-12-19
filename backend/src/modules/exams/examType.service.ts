import { Prisma } from "@prisma/client";
import { verifyAcademicYear,verifyExamType } from "../schools/schoolScope";
import type { z } from "zod";
import * as validation from "./examType.validation";
import * as repository from "./examType.repository";

export async function list(schoolId: string, query: Record<string, unknown>) {
  const { academicYearId } = query;
  if (academicYearId) await verifyAcademicYear(String(academicYearId), schoolId);
  const examTypes = await repository.list(schoolId, academicYearId);
  return examTypes;
}

export async function get(schoolId: string, params: { id: string }) {
  await verifyExamType(params.id, schoolId);
  const examType = await repository.findWithPolicies(params.id);
  return examType;
}

export async function create(schoolId: string, body: z.infer<typeof validation.examTypeSchema>) {
  const data = body;
  await verifyAcademicYear(data.academicYearId, schoolId);
  const createData: Prisma.ExamTypeCreateInput = {
    name: data.name,
    isFinal: data.isFinal,
    displayOrder: data.displayOrder,
    paperSize: data.paperSize,
    academicYear: { connect: { id: data.academicYearId } },
  };
  const examType = await repository.create(createData);
  return examType;
}

export async function update(schoolId: string, params: { id: string }, body: unknown) {
  await verifyExamType(params.id, schoolId);
  const data = validation.updateSchema.parse(body);
  const examType = await repository.update(params.id, data);
  return examType;
}

export async function remove(schoolId: string, params: { id: string }) {
  await verifyExamType(params.id, schoolId);
  await repository.remove(params.id);
  return { message: "Exam type deleted" };
}
