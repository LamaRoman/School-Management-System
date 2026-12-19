import { atMonth,rowsAtMonth,feeRate,scholarshipRate,saveMonthChange } from "./feeTimeline.service";
import { lockBooks } from "../accounting/accounting.service";
import { Prisma } from "@prisma/client";
import { BusinessRuleError } from "../../errors/BusinessRuleError";
import { NotFoundError } from "../../errors/NotFoundError";
import { verifyAcademicYear,verifyGrade,verifyStudent,verifyFeeCategory,verifyExamType } from "../schools/schoolScope";
import type { z } from "zod";
import * as validation from "./fee.validation";
import * as repository from "./feeConfig.repository";
import { inTransaction } from "./fee.repository";

type StructureEntry = z.infer<typeof validation.structureEntry>;

async function verifyStructureReferences(
  schoolId: string, academicYearId: string, gradeId: string, entries: StructureEntry[],
) {
  const grade = await verifyGrade(gradeId, schoolId);
  if (grade.academicYearId !== academicYearId) throw new BusinessRuleError("Grade does not belong to this academic year");
  const examIds = new Set(entries.flatMap(({ examTypeId }) => examTypeId ? [examTypeId] : []));
  await Promise.all([
    ...[...new Set(entries.map(entry => entry.feeCategoryId))].map(id => verifyFeeCategory(id, schoolId)),
    ...[...examIds].map(async id => {
      const exam = await verifyExamType(id, schoolId);
      if (exam.academicYearId !== academicYearId) throw new BusinessRuleError("Exam does not belong to this academic year");
    }),
  ]);
}

function structureKey(fee: { feeCategoryId: string; examTypeId?: string | null }) {
  return JSON.stringify([fee.feeCategoryId, fee.examTypeId || null]);
}

export async function listCategories(schoolId: string) {
  const categories = await repository.findCategories(schoolId);
  return categories;
}

export async function createCategory(schoolId: string, body: z.infer<typeof validation.createCategorySchema>) {
  const data = body;
  const category = await repository.createCategory(schoolId, data);
  return category;
}

export async function updateCategory(schoolId: string, params: { id: string }, body: z.infer<typeof validation.updateCategorySchema>) {
  const data = body;
  // Verify ownership
  await repository.requireCategory(schoolId, params.id);
  const category = await repository.updateCategory(params.id, data);
  return category;
}

export async function deactivateCategory(schoolId: string, params: { id: string }) {
  await repository.requireCategory(schoolId, params.id);
  await repository.deactivateCategory(params.id);
  return { message: "Category deactivated" };
}

export async function listStructure(schoolId: string, query: Record<string, unknown>) {
  const { academicYearId, gradeId } = query;
  const where: Prisma.FeeStructureWhereInput = { academicYear: { schoolId } };
  if (academicYearId) {
    await verifyAcademicYear(String(academicYearId), schoolId);
    where.academicYearId = String(academicYearId);
  }
  if (gradeId) {
    await verifyGrade(String(gradeId), schoolId);
    where.gradeId = String(gradeId);
  }
  const structures = await repository.listStructures(where);
  return rowsAtMonth(structures, validation.effectiveMonth(query.effectiveMonth));
}

export async function saveStructure(schoolId: string, body: { effectiveMonth?: unknown } | undefined) {
  const month = validation.effectiveMonth(body.effectiveMonth);
  const { academicYearId, gradeId } = validation.structureScope.parse(body);
  const { feeCategoryId, amount, frequency, examTypeId } = validation.structureEntry.parse(body);
  await verifyStructureReferences(schoolId, academicYearId, gradeId, [{ feeCategoryId, amount, frequency, examTypeId }]);

  const key = { academicYearId, gradeId, feeCategoryId, examTypeId: examTypeId || null };
  const structure = await inTransaction(async tx => {
    await lockBooks(tx, schoolId);
    const existing = await repository.findScheduledFee(tx, key);
    const rate = { amount, frequency };
    const data = { ...rate, monthChanges: saveMonthChange(existing, month, existing && feeRate(existing), rate) };
    if (existing) return repository.updateScheduledFee(tx, existing.id, data);
    return repository.createScheduledFee(tx, { ...key, ...data });
  });

  return structure;
}

export async function replaceStructure(schoolId: string, body: { effectiveMonth?: unknown } | undefined) {
  const month = validation.effectiveMonth(body.effectiveMonth);
  const { academicYearId, gradeId, entries } = validation.replaceStructureSchema.parse(body);
  const requested = new Map(entries.map(entry => [structureKey(entry), entry]));
  if (requested.size !== entries.length) throw new BusinessRuleError("Duplicate fees in this grade’s structure");
  await verifyStructureReferences(schoolId, academicYearId, gradeId, entries);

  await inTransaction(async tx => {
    await lockBooks(tx, schoolId);
    const existing = await repository.listGradeRates(tx, academicYearId, gradeId);
    for (const row of existing) {
      const key = structureKey(row);
      const entry = requested.get(key);
      requested.delete(key);
      const current = atMonth(row, month);
      if (entry ? current?.amount === entry.amount && current.frequency === entry.frequency : !current) continue;
      const rate = entry ? feeRate(entry) : null;
      await repository.updateStructureRate(tx, row.id, { ...(rate ?? {}), monthChanges: saveMonthChange(row, month, feeRate(row), rate) });
    }
    if (requested.size) {
      await repository.createStructureRates(tx, [...requested.values()].map(entry => ({
          feeCategoryId: entry.feeCategoryId, examTypeId: entry.examTypeId || null, academicYearId, gradeId,
          amount: entry.amount, frequency: entry.frequency,
          monthChanges: saveMonthChange(null, month, null, feeRate(entry)),
        })));
    }
  });
  return { message: `${entries.length} fee structure entries saved` };
}

export async function removeStructure(schoolId: string, params: { id: string }, query: Record<string, unknown>, body: { effectiveMonth?: unknown } | undefined) {
  const month = validation.effectiveMonth(body?.effectiveMonth ?? query.effectiveMonth);
  await inTransaction(async tx => {
    await lockBooks(tx, schoolId);
    const row = await repository.findStructureInSchool(tx, params.id, schoolId);
    if (!row) throw new NotFoundError("Fee structure not found");
    await repository.updateStructureRate(tx, row.id, { monthChanges: saveMonthChange(row, month, feeRate(row), null) });
  });
  return { message: "Removed" };
}

export async function listOverrides(schoolId: string, query: Record<string, unknown>) {
  const { studentId, academicYearId } = query;
  const where: Prisma.StudentFeeOverrideWhereInput = { academicYear: { schoolId } };
  if (studentId) {
    await verifyStudent(String(studentId), schoolId);
    where.studentId = String(studentId);
  }
  if (academicYearId) {
    await verifyAcademicYear(String(academicYearId), schoolId);
    where.academicYearId = String(academicYearId);
  }
  const overrides = await repository.listOverrides(where);
  return rowsAtMonth(overrides, validation.effectiveMonth(query.effectiveMonth));
}

export async function saveOverride(schoolId: string, body: z.infer<typeof validation.saveOverrideSchema>) {
  const data = body;
  if (data.discountType === "PERCENTAGE" && !data.discountPercent) throw new BusinessRuleError("discountPercent required");
  if (data.discountType === "FLAT" && data.overrideAmount === undefined) throw new BusinessRuleError("overrideAmount required");

  const [student] = await Promise.all([
    verifyStudent(data.studentId, schoolId),
    verifyFeeCategory(data.feeCategoryId, schoolId),
    verifyAcademicYear(data.academicYearId, schoolId),
  ]);
  const month = validation.effectiveMonth(body.effectiveMonth);
  const categoryScope = { academicYearId: data.academicYearId, feeCategoryId: data.feeCategoryId };
  const key = { ...categoryScope, studentId: student.id };
  const rate = {
    discountType: data.discountType, overrideAmount: data.overrideAmount ?? 0,
    discountPercent: data.discountPercent ?? null, reason: data.reason ?? null,
  };
  const override = await inTransaction(async tx => {
    await lockBooks(tx, schoolId);
    const [scheduled, individual, existing] = await Promise.all([
      repository.listSectionCategoryRates(tx, { ...categoryScope, grade: { sections: { some: { id: student.sectionId } } } }),
      repository.findAssignment(tx, key),
      repository.findOverride(tx, key),
    ]);
    if (!rowsAtMonth(scheduled, month).length && !(individual && atMonth(individual, month))) {
      throw new BusinessRuleError("Choose a fee billed to this student in the selected month.");
    }
    const changes = { ...rate, monthChanges: saveMonthChange(existing, month, existing && scholarshipRate(existing), rate) };
    return repository.saveOverride(tx, key, changes);
  });
  return override;
}

export async function removeOverride(schoolId: string, params: { id: string }, query: Record<string, unknown>, body: { effectiveMonth?: unknown } | undefined) {
  const month = validation.effectiveMonth(body?.effectiveMonth ?? query.effectiveMonth);
  await inTransaction(async tx => {
    await lockBooks(tx, schoolId);
    const row = await repository.findOverrideInSchool(tx, params.id, schoolId);
    if (!row) throw new NotFoundError("Override not found");
    await repository.updateOverride(tx, row.id, { monthChanges: saveMonthChange(row, month, scholarshipRate(row), null) });
  });
  return { message: "Removed" };
}

export async function listAssignments(schoolId: string, query: Record<string, unknown>) {
  const { studentId, academicYearId } = query;
  if (!studentId || !academicYearId) throw new BusinessRuleError("studentId and academicYearId required");
  await Promise.all([
    verifyStudent(String(studentId), schoolId),
    verifyAcademicYear(String(academicYearId), schoolId),
  ]);
  const assignments = await repository.listAssignments(studentId, academicYearId);
  return rowsAtMonth(assignments, validation.effectiveMonth(query.effectiveMonth));
}

export async function saveAssignment(schoolId: string, body: z.infer<typeof validation.saveAssignmentSchema>) {
  const data = body;
  await Promise.all([
    verifyStudent(data.studentId, schoolId),
    verifyFeeCategory(data.feeCategoryId, schoolId),
    verifyAcademicYear(data.academicYearId, schoolId),
  ]);

  const month = validation.effectiveMonth(body.effectiveMonth);
  const key = { studentId: data.studentId, feeCategoryId: data.feeCategoryId, academicYearId: data.academicYearId };
  const rate = { amount: data.amount, frequency: data.frequency };
  const assignment = await inTransaction(async tx => {
    await lockBooks(tx, schoolId);
    const [gradeStructures, existing] = await Promise.all([
      repository.listStudentCategoryRates(tx, key),
      repository.findAssignment(tx, key),
    ]);
    if (rowsAtMonth(gradeStructures, month).length) {
      throw new BusinessRuleError("This fee category is already assigned at the grade level. Use Fee Structure tab instead.");
    }
    const changes = { ...rate, monthChanges: saveMonthChange(existing, month, existing && feeRate(existing), rate) };
    return repository.saveAssignment(tx, key, changes);
  });
  return assignment;
}

export async function removeAssignment(schoolId: string, params: { id: string }, query: Record<string, unknown>, body: { effectiveMonth?: unknown } | undefined) {
  const month = validation.effectiveMonth(body?.effectiveMonth ?? query.effectiveMonth);
  await inTransaction(async tx => {
    await lockBooks(tx, schoolId);
    const row = await repository.findAssignmentInSchool(tx, params.id, schoolId);
    if (!row) throw new NotFoundError("Assignment not found");
    await repository.updateAssignment(tx, row.id, { monthChanges: saveMonthChange(row, month, feeRate(row), null) });
  });
  return { message: "Removed" };
}
