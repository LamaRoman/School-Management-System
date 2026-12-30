import type { Prisma } from "@prisma/client";
import prisma from "../../../utils/prisma";
import { BusinessRuleError } from "../../../errors/BusinessRuleError";
import type { CreateAcademicYear, UpdateAcademicYear } from "./academicYear.validation";

export function list(schoolId: string) {
  return prisma.academicYear.findMany({
    where: { schoolId },
    orderBy: { yearBS: "desc" },
    include: { _count: { select: { grades: true } } },
  });
}

export function findActive(schoolId: string) {
  return prisma.academicYear.findFirst({
    where: { isActive: true, schoolId },
    include: { grades: { orderBy: { displayOrder: "asc" } } },
  });
}

export function find(schoolId: string, id: string) {
  return prisma.academicYear.findUniqueOrThrow({
    where: { id, schoolId },
    include: {
      grades: { orderBy: { displayOrder: "asc" }, include: { sections: true } },
      examTypes: { orderBy: { displayOrder: "asc" } },
    },
  });
}

export function inTransaction<T>(run: (tx: Prisma.TransactionClient) => Promise<T>) {
  return prisma.$transaction(run);
}

export async function deactivateCurrent(tx: Prisma.TransactionClient, schoolId: string) {
  // Lock the school even before it has any years, so concurrent first
  // activations for the same school are serialized.
  await tx.$queryRaw`SELECT id FROM schools WHERE id = ${schoolId} FOR NO KEY UPDATE`;
  await tx.academicYear.updateMany({ where: { schoolId, isActive: true }, data: { isActive: false } });
}

export function create(tx: Prisma.TransactionClient, schoolId: string, input: CreateAcademicYear) {
  const { yearBS, startDate, endDate, isActive } = input;
  return tx.academicYear.create({ data: { schoolId, yearBS, startDate, endDate, isActive } });
}

export function update(tx: Prisma.TransactionClient, schoolId: string, id: string, input: UpdateAcademicYear) {
  return tx.academicYear.update({ where: { id, schoolId }, data: input });
}

export function remove(schoolId: string, id: string, confirmation: string) {
  return prisma.$transaction(async tx => {
    // Serialize confirmation and deletion with activation and year-label edits.
    await tx.$queryRaw`SELECT id FROM schools WHERE id = ${schoolId} FOR NO KEY UPDATE`;
    await tx.$queryRaw`SELECT id FROM academic_years WHERE id = ${id} AND school_id = ${schoolId} FOR UPDATE`;
    const year = await tx.academicYear.findUniqueOrThrow({ where: { id, schoolId }, select: { yearBS: true } });
    if (confirmation.trim().toLowerCase() !== `delete ${year.yearBS} year record`.toLowerCase()) {
      throw new BusinessRuleError("Type the exact academic year deletion confirmation.");
    }
    return tx.academicYear.delete({ where: { id, schoolId } });
  });
}
