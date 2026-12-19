import { Prisma } from "@prisma/client";
import prisma from "../../../utils/prisma";
import type { z } from "zod";
import type * as validation from "./examType.validation";

export function list(schoolId: string, academicYearId: string | undefined) {
  return prisma.examType.findMany({
    where: academicYearId !== undefined
      ? { academicYearId }
      : { academicYear: { schoolId } },
    orderBy: { displayOrder: "asc" },
  });
}

export function findWithPolicies(id: string) {
  return prisma.examType.findUniqueOrThrow({
    where: { id: id },
    include: { gradingPolicies: true },
  });
}

export function create(createData: Prisma.ExamTypeCreateInput) {
  return prisma.examType.create({ data: createData });
}

export function update(id: string, data: z.infer<typeof validation.updateSchema>) {
  return prisma.examType.update({ where: { id: id }, data });
}

export function remove(id: string) {
  return prisma.examType.delete({ where: { id: id } });
}
