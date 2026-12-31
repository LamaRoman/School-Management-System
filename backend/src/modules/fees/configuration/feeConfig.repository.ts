import { Prisma } from "@prisma/client";
import prisma from "../../../utils/prisma";
import type { z } from "zod";
import type * as validation from "../fee.validation";

const structureDetails = {
  feeCategory: { select: { id: true, name: true } },
  examType: { select: { id: true, name: true } },
} as const;

export function findCategories(schoolId: string) {
  return prisma.feeCategory.findMany({
    where: { isActive: true, schoolId, stockLabel: null },
    orderBy: { name: "asc" },
  });
}

export function createCategory(schoolId: string, data: z.infer<typeof validation.createCategorySchema>) {
  return prisma.feeCategory.create({ data: { name: data.name, description: data.description, schoolId } });
}

export function requireCategory(schoolId: string, id: string) {
  return prisma.feeCategory.findFirstOrThrow({ where: { id: id, schoolId, stockLabel: null } });
}

export function updateCategory(id: string, data: z.infer<typeof validation.updateCategorySchema>) {
  return prisma.feeCategory.update({ where: { id: id }, data });
}

export function deactivateCategory(id: string) {
  return prisma.feeCategory.update({ where: { id: id }, data: { isActive: false } });
}

export function listStructures(where: Prisma.FeeStructureWhereInput) {
  return prisma.feeStructure.findMany({
    where,
    include: {
      feeCategory: { select: { id: true, name: true } },
      grade: { select: { id: true, name: true } },
      examType: { select: { id: true, name: true } },
    },
    orderBy: { feeCategory: { name: "asc" } },
  });
}

export function findScheduledFee(tx: Prisma.TransactionClient, key: Prisma.FeeStructureWhereInput) {
  return tx.feeStructure.findFirst({ where: key, orderBy: { id: "asc" } });
}

export function updateScheduledFee(tx: Prisma.TransactionClient, id: string, data: Prisma.FeeStructureUncheckedUpdateInput) {
  return tx.feeStructure.update({ where: { id: id }, data, include: structureDetails });
}

export function createScheduledFee(tx: Prisma.TransactionClient, data: Prisma.FeeStructureUncheckedCreateInput) {
  return tx.feeStructure.create({ data: data, include: structureDetails });
}

export function listGradeRates(tx: Prisma.TransactionClient, academicYearId: string, gradeId: string) {
  return tx.feeStructure.findMany({ where: { academicYearId, gradeId } });
}

export function updateStructureRate(tx: Prisma.TransactionClient, id: string, data: Prisma.FeeStructureUncheckedUpdateInput) {
  return tx.feeStructure.update({
    where: { id: id },
    data: data,
  });
}

export function createStructureRates(tx: Prisma.TransactionClient, data: Prisma.FeeStructureCreateManyInput[]) {
  return tx.feeStructure.createMany({
    data: data,
  });
}

export function findStructureInSchool(tx: Prisma.TransactionClient, id: string, schoolId: string) {
  return tx.feeStructure.findFirst({ where: { id: id, academicYear: { schoolId } } });
}

export function listOverrides(where: Prisma.StudentFeeOverrideWhereInput) {
  return prisma.studentFeeOverride.findMany({
    where,
    include: {
      feeCategory: { select: { id: true, name: true } },
      student: { select: { id: true, name: true } },
    },
  });
}

export function listSectionCategoryRates(tx: Prisma.TransactionClient, where: Prisma.FeeStructureWhereInput) {
  return tx.feeStructure.findMany({
    where: where,
  });
}

export function findAssignment(tx: Prisma.TransactionClient, key: { studentId: string; feeCategoryId: string; academicYearId: string }) {
  return tx.studentFeeAssignment.findUnique({ where: { studentId_feeCategoryId_academicYearId: key } });
}

export function findOverride(tx: Prisma.TransactionClient, key: { studentId: string; feeCategoryId: string; academicYearId: string }) {
  return tx.studentFeeOverride.findUnique({ where: { studentId_feeCategoryId_academicYearId: key } });
}

export function saveOverride(tx: Prisma.TransactionClient, key: { studentId: string; feeCategoryId: string; academicYearId: string }, changes: { discountType: string; overrideAmount: number; discountPercent: number | null; reason: string | null; monthChanges: Prisma.InputJsonArray }) {
  return tx.studentFeeOverride.upsert({
    where: { studentId_feeCategoryId_academicYearId: key }, update: changes, create: { ...key, ...changes },
  });
}

export function findOverrideInSchool(tx: Prisma.TransactionClient, id: string, schoolId: string) {
  return tx.studentFeeOverride.findFirst({ where: { id: id, academicYear: { schoolId }, student: { archivedAt: null } } });
}

export function updateOverride(tx: Prisma.TransactionClient, id: string, data: Prisma.StudentFeeOverrideUncheckedUpdateInput) {
  return tx.studentFeeOverride.update({
    where: { id: id }, data: data,
  });
}

export function listAssignments(studentId: string, academicYearId: string) {
  return prisma.studentFeeAssignment.findMany({
    where: { studentId, academicYearId, feeCategory: { stockLabel: null } },
    include: { feeCategory: { select: { id: true, name: true } } },
    orderBy: { createdAt: "desc" },
  });
}

export function listStudentCategoryRates(tx: Prisma.TransactionClient, key: { studentId: string; feeCategoryId: string; academicYearId: string }) {
  return tx.feeStructure.findMany({
    where: {
      academicYearId: key.academicYearId, feeCategoryId: key.feeCategoryId,
      grade: { sections: { some: { students: { some: { id: key.studentId, archivedAt: null } } } } },
    },
  });
}

export function saveAssignment(tx: Prisma.TransactionClient, key: { studentId: string; feeCategoryId: string; academicYearId: string }, changes: { amount: number; frequency: string; monthChanges: Prisma.InputJsonArray }) {
  return tx.studentFeeAssignment.upsert({
    where: { studentId_feeCategoryId_academicYearId: key },
    create: { ...key, ...changes }, update: changes,
    include: { feeCategory: { select: { id: true, name: true } } },
  });
}

export function findAssignmentInSchool(tx: Prisma.TransactionClient, id: string, schoolId: string) {
  return tx.studentFeeAssignment.findFirst({ where: { id: id, academicYear: { schoolId }, feeCategory: { stockLabel: null }, student: { archivedAt: null } } });
}

export function updateAssignment(tx: Prisma.TransactionClient, id: string, data: Prisma.StudentFeeAssignmentUncheckedUpdateInput) {
  return tx.studentFeeAssignment.update({
    where: { id: id }, data: data,
  });
}
