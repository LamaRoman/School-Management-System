import { Prisma } from "@prisma/client";
import { verifyAcademicYear,verifyExamType } from "../../schools/schoolScope";
import type { z } from "zod";
import type * as validation from "./examType.validation";
import * as repository from "./examType.repository";
import type * as queries from "../examQueries.validation";

export async function list(schoolId: string, query: ReturnType<typeof queries.examTypeQuery>) {
  const { academicYearId } = query;
  if (academicYearId !== undefined) await verifyAcademicYear(academicYearId, schoolId);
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

export async function update(schoolId: string, params: { id: string }, input: ReturnType<typeof validation.updateSchema.safeParse>) {
  await verifyExamType(params.id, schoolId);
  if (input.success === false) throw input.error;
  const examType = await repository.update(params.id, input.data);
  return examType;
}

export async function remove(schoolId: string, params: { id: string }) {
  await verifyExamType(params.id, schoolId);
  await repository.remove(params.id);
  return { message: "Exam type deleted" };
}
