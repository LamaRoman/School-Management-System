import { buildInvoice, issueNotice, noticeAmounts, type InvoiceResult } from "./feeNotice.service";
import { atMonth, rowsAtMonth, feeRate, scholarshipRate, saveMonthChange } from "./feeTimeline.service";
import { feeStartSelection, startMonthFor, buildExamMonthMap, nepaliMonths, feeObligations, summarizeObligations, createFeePaymentAllocator, feeAllocationKey, feeMinorUnits, feeRupees, sumFeeAmounts } from "./feeObligations.service";
import { createHash, randomUUID } from "node:crypto";
import { assertPostingDate, createJournal, lockBooks } from "../accounting/accounting.service";
import { postFeeReceipt } from "./feeAccounting.service";
import { feeReceiptTiming, normalizeReceiptDate, todayInNepalBS } from "./feeReceiptDate.service";
import { Prisma } from "@prisma/client";
import { Router } from "express";
import { z } from "zod";
import prisma from "../../utils/prisma";
import { authenticate, authorize, getSchoolId } from "../auth/auth";
import { AppError } from "../../errors/errorHandler";
import { verifyAcademicYear, verifyGrade, verifySection, verifyStudent, verifyFeeCategory, verifyExamType } from "../schools/schoolScope";
import logger from "../../utils/logger";
import { receiptSchoolSelect, receiptStudentSelect, receiptStudentDetails, snapshotReceiptStudent } from "./feeReceiptSnapshot.service";
import { sanitizeSchool } from "../schools/sanitizeSchool";

const router = Router();
const financeWrite = authorize("ACCOUNTANT");
const feeAmount = z.number().min(0).max(500_000)
  .refine(amount => new Prisma.Decimal(amount).decimalPlaces() <= 2, "Use at most two decimal places for fees");

const effectiveMonthInput = z.string().refine(month => nepaliMonths.includes(month), "Choose a valid effective month.")
  .transform(month => nepaliMonths.indexOf(month) + 1);

function effectiveMonth(value: unknown) {
  return value === undefined ? Number(todayInNepalBS().split("/")[1]) : effectiveMonthInput.parse(value);
}

// ─── FEE CATEGORIES ──────────────────────────────────────────────────────────

router.get("/categories", authenticate, authorize("ADMIN", "ACCOUNTANT"), async (req, res) => {
  const schoolId = getSchoolId(req);
  const categories = await prisma.feeCategory.findMany({
    where: { isActive: true, schoolId },
    orderBy: { name: "asc" },
  });
  res.json({ data: categories });
});

router.post("/categories", authenticate, financeWrite, async (req, res) => {
  const schoolId = getSchoolId(req);
  const schema = z.object({
    name: z.string().min(1),
    description: z.string().optional(),
  });
  const data = schema.parse(req.body);
  const category = await prisma.feeCategory.create({ data: { name: data.name, description: data.description, schoolId } });
  res.status(201).json({ data: category });
});

router.put("/categories/:id", authenticate, financeWrite, async (req, res) => {
  const schoolId = getSchoolId(req);
  const schema = z.object({
    name: z.string().min(1).optional(),
    description: z.string().optional(),
    isActive: z.boolean().optional(),
  });
  const data = schema.parse(req.body);
  // Verify ownership
  await prisma.feeCategory.findFirstOrThrow({ where: { id: req.params.id, schoolId } });
  const category = await prisma.feeCategory.update({ where: { id: req.params.id }, data });
  res.json({ data: category });
});

router.delete("/categories/:id", authenticate, financeWrite, async (req, res) => {
  const schoolId = getSchoolId(req);
  await prisma.feeCategory.findFirstOrThrow({ where: { id: req.params.id, schoolId } });
  await prisma.feeCategory.update({ where: { id: req.params.id }, data: { isActive: false } });
  res.json({ data: { message: "Category deactivated" } });
});

// ─── FEE STRUCTURE ────────────────────────────────────────────────────────────

router.get("/structure", authenticate, authorize("ADMIN", "ACCOUNTANT"), async (req, res) => {
  const schoolId = getSchoolId(req);
  const { academicYearId, gradeId } = req.query;
  const where: Prisma.FeeStructureWhereInput = { academicYear: { schoolId } };
  if (academicYearId) {
    await verifyAcademicYear(String(academicYearId), schoolId);
    where.academicYearId = String(academicYearId);
  }
  if (gradeId) {
    await verifyGrade(String(gradeId), schoolId);
    where.gradeId = String(gradeId);
  }
  const structures = await prisma.feeStructure.findMany({
    where,
    include: {
      feeCategory: { select: { id: true, name: true } },
      grade: { select: { id: true, name: true } },
      examType: { select: { id: true, name: true } },
    },
    orderBy: { feeCategory: { name: "asc" } },
  });
  res.json({ data: rowsAtMonth(structures, effectiveMonth(req.query.effectiveMonth)) });
});

const structureEntry = z.object({
  feeCategoryId: z.string().min(1),
  amount: feeAmount,
  frequency: z.enum(["MONTHLY", "ANNUAL", "ONE_TIME", "PER_EXAM"]),
  examTypeId: z.string().optional(),
}).refine(entry => entry.frequency !== "PER_EXAM" || Boolean(entry.examTypeId), {
  message: "Select an exam for each per-exam fee",
  path: ["examTypeId"],
}).transform(({ feeCategoryId, amount, frequency, examTypeId }) => ({ feeCategoryId, amount, frequency, examTypeId }));

const structureScope = z.object({
  academicYearId: z.string().min(1),
  gradeId: z.string().min(1),
});

type StructureEntry = z.infer<typeof structureEntry>;

async function verifyStructureReferences(
  schoolId: string, academicYearId: string, gradeId: string, entries: StructureEntry[],
) {
  const grade = await verifyGrade(gradeId, schoolId);
  if (grade.academicYearId !== academicYearId) throw new AppError("Grade does not belong to this academic year");
  const examIds = new Set(entries.flatMap(({ examTypeId }) => examTypeId ? [examTypeId] : []));
  await Promise.all([
    ...[...new Set(entries.map(entry => entry.feeCategoryId))].map(id => verifyFeeCategory(id, schoolId)),
    ...[...examIds].map(async id => {
      const exam = await verifyExamType(id, schoolId);
      if (exam.academicYearId !== academicYearId) throw new AppError("Exam does not belong to this academic year");
    }),
  ]);
}

// Serialize structure changes with fee posting, including schedules with a nullable exam ID.
router.post("/structure", authenticate, financeWrite, async (req, res) => {
  const schoolId = getSchoolId(req);
  const month = effectiveMonth(req.body.effectiveMonth);
  const { academicYearId, gradeId } = structureScope.parse(req.body);
  const { feeCategoryId, amount, frequency, examTypeId } = structureEntry.parse(req.body);
  await verifyStructureReferences(schoolId, academicYearId, gradeId, [{ feeCategoryId, amount, frequency, examTypeId }]);

  const key = { academicYearId, gradeId, feeCategoryId, examTypeId: examTypeId || null };
  const include = {
    feeCategory: { select: { id: true, name: true } },
    examType: { select: { id: true, name: true } },
  };
  const structure = await prisma.$transaction(async tx => {
    await lockBooks(tx, schoolId);
    const existing = await tx.feeStructure.findFirst({ where: key, orderBy: { id: "asc" } });
    const rate = { amount, frequency };
    const data = { ...rate, monthChanges: saveMonthChange(existing, month, existing && feeRate(existing), rate) };
    if (existing) return tx.feeStructure.update({ where: { id: existing.id }, data, include });
    return tx.feeStructure.create({ data: { ...key, ...data }, include });
  });

  res.status(201).json({ data: structure });
});

function structureKey(fee: { feeCategoryId: string; examTypeId?: string | null }) {
  return JSON.stringify([fee.feeCategoryId, fee.examTypeId || null]);
}

router.post("/structure/bulk", authenticate, financeWrite, async (req, res) => {
  const schoolId = getSchoolId(req);
  const month = effectiveMonth(req.body.effectiveMonth);
  const { academicYearId, gradeId, entries } = structureScope.extend({
    entries: z.array(structureEntry).max(50),
  }).parse(req.body);
  const requested = new Map(entries.map(entry => [structureKey(entry), entry]));
  if (requested.size !== entries.length) throw new AppError("Duplicate fees in this grade’s structure");
  await verifyStructureReferences(schoolId, academicYearId, gradeId, entries);

  await prisma.$transaction(async tx => {
    await lockBooks(tx, schoolId);
    const existing = await tx.feeStructure.findMany({ where: { academicYearId, gradeId } });
    for (const row of existing) {
      const key = structureKey(row);
      const entry = requested.get(key);
      requested.delete(key);
      const current = atMonth(row, month);
      if (entry ? current?.amount === entry.amount && current.frequency === entry.frequency : !current) continue;
      const rate = entry ? feeRate(entry) : null;
      await tx.feeStructure.update({
        where: { id: row.id },
        data: { ...(rate ?? {}), monthChanges: saveMonthChange(row, month, feeRate(row), rate) },
      });
    }
    if (requested.size) {
      await tx.feeStructure.createMany({
        data: [...requested.values()].map(entry => ({
          feeCategoryId: entry.feeCategoryId, examTypeId: entry.examTypeId || null, academicYearId, gradeId,
          amount: entry.amount, frequency: entry.frequency,
          monthChanges: saveMonthChange(null, month, null, feeRate(entry)),
        })),
      });
    }
  });
  res.status(201).json({ data: { message: `${entries.length} fee structure entries saved` } });
});

router.delete("/structure/:id", authenticate, financeWrite, async (req, res) => {
  const schoolId = getSchoolId(req);
  const month = effectiveMonth(req.body?.effectiveMonth ?? req.query.effectiveMonth);
  await prisma.$transaction(async tx => {
    await lockBooks(tx, schoolId);
    const row = await tx.feeStructure.findFirst({ where: { id: req.params.id, academicYear: { schoolId } } });
    if (!row) throw new AppError("Fee structure not found", 404);
    await tx.feeStructure.update({
      where: { id: row.id }, data: { monthChanges: saveMonthChange(row, month, feeRate(row), null) },
    });
  });
  res.json({ data: { message: "Removed" } });
});

// ─── OVERRIDES (Scholarships) ─────────────────────────────────────────────────

router.get("/overrides", authenticate, authorize("ADMIN", "ACCOUNTANT"), async (req, res) => {
  const schoolId = getSchoolId(req);
  const { studentId, academicYearId } = req.query;
  const where: Prisma.StudentFeeOverrideWhereInput = { academicYear: { schoolId } };
  if (studentId) {
    await verifyStudent(String(studentId), schoolId);
    where.studentId = String(studentId);
  }
  if (academicYearId) {
    await verifyAcademicYear(String(academicYearId), schoolId);
    where.academicYearId = String(academicYearId);
  }
  const overrides = await prisma.studentFeeOverride.findMany({
    where,
    include: {
      feeCategory: { select: { id: true, name: true } },
      student: { select: { id: true, name: true } },
    },
  });
  res.json({ data: rowsAtMonth(overrides, effectiveMonth(req.query.effectiveMonth)) });
});

router.post("/overrides", authenticate, financeWrite, async (req, res) => {
  const schema = z.object({
    studentId: z.string().min(1),
    feeCategoryId: z.string().min(1),
    academicYearId: z.string().min(1),
    discountType: z.enum(["FLAT", "PERCENTAGE"]),
    overrideAmount: feeAmount.optional(),
    discountPercent: z.number().min(0).max(100).optional(),
    reason: z.string().max(500).optional(),
  });
  const data = schema.parse(req.body);
  if (data.discountType === "PERCENTAGE" && !data.discountPercent) throw new AppError("discountPercent required");
  if (data.discountType === "FLAT" && data.overrideAmount === undefined) throw new AppError("overrideAmount required");
  const schoolId = getSchoolId(req);
  const [student] = await Promise.all([
    verifyStudent(data.studentId, schoolId),
    verifyFeeCategory(data.feeCategoryId, schoolId),
    verifyAcademicYear(data.academicYearId, schoolId),
  ]);
  const month = effectiveMonth(req.body.effectiveMonth);
  const categoryScope = { academicYearId: data.academicYearId, feeCategoryId: data.feeCategoryId };
  const key = { ...categoryScope, studentId: student.id };
  const rate = {
    discountType: data.discountType, overrideAmount: data.overrideAmount ?? 0,
    discountPercent: data.discountPercent ?? null, reason: data.reason ?? null,
  };
  const override = await prisma.$transaction(async tx => {
    await lockBooks(tx, schoolId);
    const [scheduled, individual, existing] = await Promise.all([
      tx.feeStructure.findMany({
        where: { ...categoryScope, grade: { sections: { some: { id: student.sectionId } } } },
      }),
      tx.studentFeeAssignment.findUnique({ where: { studentId_feeCategoryId_academicYearId: key } }),
      tx.studentFeeOverride.findUnique({ where: { studentId_feeCategoryId_academicYearId: key } }),
    ]);
    if (!rowsAtMonth(scheduled, month).length && !(individual && atMonth(individual, month))) {
      throw new AppError("Choose a fee billed to this student in the selected month.");
    }
    const changes = { ...rate, monthChanges: saveMonthChange(existing, month, existing && scholarshipRate(existing), rate) };
    return tx.studentFeeOverride.upsert({
      where: { studentId_feeCategoryId_academicYearId: key }, update: changes, create: { ...key, ...changes },
    });
  });
  res.json({ data: override });
});

router.delete("/overrides/:id", authenticate, financeWrite, async (req, res) => {
  const schoolId = getSchoolId(req);
  const month = effectiveMonth(req.body?.effectiveMonth ?? req.query.effectiveMonth);
  await prisma.$transaction(async tx => {
    await lockBooks(tx, schoolId);
    const row = await tx.studentFeeOverride.findFirst({ where: { id: req.params.id, academicYear: { schoolId } } });
    if (!row) throw new AppError("Override not found", 404);
    await tx.studentFeeOverride.update({
      where: { id: row.id }, data: { monthChanges: saveMonthChange(row, month, scholarshipRate(row), null) },
    });
  });
  res.json({ data: { message: "Removed" } });
});

// ─── INDIVIDUAL FEE ASSIGNMENTS (hostel, food, etc.) ─────────────────────────

router.get("/assignments", authenticate, authorize("ADMIN", "ACCOUNTANT"), async (req, res) => {
  const schoolId = getSchoolId(req);
  const { studentId, academicYearId } = req.query;
  if (!studentId || !academicYearId) throw new AppError("studentId and academicYearId required");
  await Promise.all([
    verifyStudent(String(studentId), schoolId),
    verifyAcademicYear(String(academicYearId), schoolId),
  ]);
  const assignments = await prisma.studentFeeAssignment.findMany({
    where: { studentId: String(studentId), academicYearId: String(academicYearId) },
    include: { feeCategory: { select: { id: true, name: true } } },
    orderBy: { createdAt: "desc" },
  });
  res.json({ data: rowsAtMonth(assignments, effectiveMonth(req.query.effectiveMonth)) });
});

router.post("/assignments", authenticate, financeWrite, async (req, res) => {
  const schoolId = getSchoolId(req);
  const schema = z.object({
    studentId: z.string().min(1),
    feeCategoryId: z.string().min(1),
    academicYearId: z.string().min(1),
    amount: feeAmount,
    frequency: z.enum(["MONTHLY", "ANNUAL", "ONE_TIME"]),
  });
  const data = schema.parse(req.body);
  await Promise.all([
    verifyStudent(data.studentId, schoolId),
    verifyFeeCategory(data.feeCategoryId, schoolId),
    verifyAcademicYear(data.academicYearId, schoolId),
  ]);

  const month = effectiveMonth(req.body.effectiveMonth);
  const key = { studentId: data.studentId, feeCategoryId: data.feeCategoryId, academicYearId: data.academicYearId };
  const rate = { amount: data.amount, frequency: data.frequency };
  const assignment = await prisma.$transaction(async tx => {
    await lockBooks(tx, schoolId);
    const [gradeStructures, existing] = await Promise.all([
      tx.feeStructure.findMany({
        where: {
          academicYearId: key.academicYearId, feeCategoryId: key.feeCategoryId,
          grade: { sections: { some: { students: { some: { id: key.studentId } } } } },
        },
      }),
      tx.studentFeeAssignment.findUnique({ where: { studentId_feeCategoryId_academicYearId: key } }),
    ]);
    if (rowsAtMonth(gradeStructures, month).length) {
      throw new AppError("This fee category is already assigned at the grade level. Use Fee Structure tab instead.");
    }
    const changes = { ...rate, monthChanges: saveMonthChange(existing, month, existing && feeRate(existing), rate) };
    return tx.studentFeeAssignment.upsert({
      where: { studentId_feeCategoryId_academicYearId: key },
      create: { ...key, ...changes }, update: changes,
      include: { feeCategory: { select: { id: true, name: true } } },
    });
  });
  res.status(201).json({ data: assignment });
});

router.delete("/assignments/:id", authenticate, financeWrite, async (req, res) => {
  const schoolId = getSchoolId(req);
  const month = effectiveMonth(req.body?.effectiveMonth ?? req.query.effectiveMonth);
  await prisma.$transaction(async tx => {
    await lockBooks(tx, schoolId);
    const row = await tx.studentFeeAssignment.findFirst({ where: { id: req.params.id, academicYear: { schoolId } } });
    if (!row) throw new AppError("Assignment not found", 404);
    await tx.studentFeeAssignment.update({
      where: { id: row.id }, data: { monthChanges: saveMonthChange(row, month, feeRate(row), null) },
    });
  });
  res.json({ data: { message: "Removed" } });
});

// ─── PAYMENTS ─────────────────────────────────────────────────────────────────

router.get("/payments", authenticate, authorize("ADMIN", "ACCOUNTANT"), async (req, res) => {
  const schoolId = getSchoolId(req);
  const { studentId, academicYearId, page = "1", limit = "100" } = req.query;
  const where: Prisma.FeePaymentWhereInput = { deletedAt: null, academicYear: { schoolId } };
  if (studentId) {
    await verifyStudent(String(studentId), schoolId);
    where.studentId = String(studentId);
  }
  if (academicYearId) {
    await verifyAcademicYear(String(academicYearId), schoolId);
    where.academicYearId = String(academicYearId);
  }
  const pageNum = Math.max(1, parseInt(String(page)));
  const pageSize = Math.min(500, Math.max(1, parseInt(String(limit))));
  const [payments, total] = await Promise.all([
    prisma.feePayment.findMany({
      where,
      include: {
        student: { select: { id: true, name: true, rollNo: true } },
        feeCategory: { select: { id: true, name: true } },
      },
      orderBy: { createdAt: "desc" },
      skip: (pageNum - 1) * pageSize,
      take: pageSize,
    }),
    prisma.feePayment.count({ where }),
  ]);
  res.json({ data: payments, total, page: pageNum, pages: Math.ceil(total / pageSize) });
});

router.post("/notices", authenticate, financeWrite, async (req, res) => {
  const schoolId = getSchoolId(req);
  const { studentId, sectionId, academicYearId, month, dueDate } = z.object({
    dueDate: z.string().optional(),
    studentId: z.string().min(1).optional(), sectionId: z.string().min(1).optional(),
    academicYearId: z.string().min(1), month: z.string().refine(value => nepaliMonths.includes(value)),
  }).refine(value => !!value.studentId !== !!value.sectionId).parse(req.body);
  await verifyAcademicYear(academicYearId, schoolId);
  if (dueDate !== undefined) assertPostingDate(dueDate);
  const issue = (id: string) => issueNotice(schoolId, academicYearId, id, month, req.user!.userId, dueDate);
  if (studentId) {
    await verifyStudent(studentId, schoolId);
    const snapshot = await issue(studentId);
    if (!snapshot) throw new AppError("This month precedes the fee start or the notice was cancelled. Check the ledger and notice history.", 409);
    return res.json({ data: snapshot });
  }
  await verifySection(sectionId!, schoolId);
  const students = await prisma.student.findMany({
    where: { sectionId, status: "ACTIVE", isActive: true }, select: { id: true }, orderBy: [{ rollNo: "asc" }, { id: "asc" }],
  });
  const notices = [];
  for (const student of students) {
    const snapshot = await issue(student.id);
    if (snapshot) notices.push(snapshot);
  }
  res.json({ data: notices });
});

router.post("/notices/:id/change", authenticate, financeWrite, async (req, res) => {
  const schoolId = getSchoolId(req);
  const actorId = req.user!.userId;
  const { version, action, reason, dueDate } = z.object({
    action: z.enum(["REVISE", "CANCEL"]), reason: z.string().trim().min(1).max(500),
    version: z.number().int().positive(), dueDate: z.string().optional(),
  }).parse(req.body);
  if (dueDate !== undefined) assertPostingDate(dueDate);
  const result = await prisma.$transaction(async tx => {
    await lockBooks(tx, schoolId);
    const notice = await tx.feeNotice.findFirst({ where: { id: req.params.id, schoolId } });
    if (!notice) throw new AppError("Notice unavailable.", 404);
    if (notice.version !== version || notice.cancelledAt) throw new AppError("Refresh this notice before continuing.", 409);
    const { id, studentId, academicYearId, month, reference } = notice;
    const old = notice.snapshot as Prisma.InputJsonObject;
    await tx.feeNoticeRevision.create({ data: { noticeId: id, version, actorId, snapshot: old, reason, action } });
    const next = action === "REVISE" ? {
      ...await buildInvoice(studentId, academicYearId, month, tx),
      school: old.school, reference, version: version + 1, noticeDate: todayInNepalBS(),
      dueDate: dueDate ?? notice.dueDate,
    } : null;
    await tx.auditLog.create({ data: { userId: actorId, entity: "FeeNotice", entityId: id,
      action: next ? "NOTICE_REVISED" : "NOTICE_CANCELLED", detail: { reason, reference, version } } });
    return tx.feeNotice.update({
      where: { id }, data: next ? { snapshot: next, dueDate: next.dueDate, version: version + 1 } : { cancelledAt: new Date() },
      select: { reference: true, version: true, cancelledAt: true },
    });
  });
  res.json({ data: result });
});

router.get("/notices/:id/history", authenticate, authorize("ADMIN", "ACCOUNTANT"), async (req, res) => {
  const record = await prisma.feeNotice.findFirst({
    where: { schoolId: getSchoolId(req), id: req.params.id },
    select: {
      issuedAt: true, issuedBy: true,
      history: { orderBy: { version: "desc" } },
      payments: { select: { receiptNumber: true, noticeVersion: true, amount: true, paymentDate: true, deletedAt: true, externalReceipt: true },
        orderBy: { createdAt: "desc" } },
    },
  });
  if (!record) throw new AppError("Notice unavailable.", 404);
  res.set("Cache-Control", "private, no-store").json({ data: record });
});

router.get("/notices", authenticate, authorize("ADMIN", "ACCOUNTANT"), async (req, res) => {
  const schoolId = getSchoolId(req);
  const filter = z.string().trim().min(1).max(150).optional();
  const { academicYearId, reference, studentId, gradeId, sectionId, month, name, before, noticeDate, register } = z.object({
    academicYearId: z.string().min(1), reference: filter, studentId: filter, gradeId: filter, sectionId: filter,
    month: filter, name: filter, before: filter, noticeDate: filter, register: z.literal("1").optional(),
  }).parse(req.query);
  const notices = await prisma.feeNotice.findMany({
    where: { schoolId, academicYearId, reference, studentId, month,
      cancelledAt: register ? undefined : null,
      student: { name: name ? { contains: name, mode: "insensitive" } : undefined, sectionId, section: { gradeId } },
      snapshot: noticeDate ? { path: ["noticeDate"], equals: noticeDate } : undefined,
      id: before ? { lt: before } : undefined,
    },
    orderBy: { id: "desc" }, take: register ? 31 : 50,
    select: { id: true, reference: true, version: true, studentId: true, month: true, snapshot: true, cancelledAt: true, dueDate: true },
  });
  const page = register ? notices.slice(0, 30) : notices;
  const balances = new Map<string, Map<string, number>>();
  const today = todayInNepalBS();
  for (const row of page) {
    if (!row.cancelledAt && !balances.has(row.studentId)) {
      const current = await buildInvoice(row.studentId, academicYearId, nepaliMonths[11]);
      balances.set(row.studentId, noticeAmounts(current));
    }
  }
  const rows = page.map(notice => {
    const snapshot = notice.snapshot as unknown as InvoiceResult;
    const live = balances.get(notice.studentId);
    let remaining = 0;
    for (const [key, original] of noticeAmounts(snapshot)) remaining += Math.min(original, live?.get(key) ?? 0);
    const overdue = !notice.cancelledAt && remaining > 0 && !!notice.dueDate && notice.dueDate < today;
    const status = notice.cancelledAt ? "Cancelled" : remaining === 0 ? "Settled"
      : remaining < feeMinorUnits(snapshot.grandTotal) ? "Partial" : "Outstanding";
    return { ...notice, remaining: notice.cancelledAt ? null : feeRupees(remaining), status, overdue };
  });
  res.set("Cache-Control", "private, no-store").json({ data: register
    ? { rows, next: notices.length > page.length ? page.at(-1)?.id : null } : rows });
});

async function paymentBalances(
  tx: Prisma.TransactionClient, gradeId: string, academicYearId: string,
  assignments: Parameters<typeof feeObligations>[1], overrides: Parameters<typeof feeObligations>[2],
  payments: { feeCategoryId: string; paidMonth: string | null; amount: number }[], startMonth: number,
) {
  const [structures, routines] = await Promise.all([
    tx.feeStructure.findMany({ where: { gradeId, academicYearId } }),
    tx.examRoutine.findMany({ where: { gradeId }, select: { examDate: true, examTypeId: true } }),
  ]);
  const obligations = feeObligations(
    structures, assignments, overrides, buildExamMonthMap(routines), startMonth,
  );
  const balances = new Map<string, number>();
  for (const fee of obligations) {
    const key = feeAllocationKey(fee.feeCategoryId, fee.paidMonth);
    balances.set(key, (balances.get(key) ?? 0) + feeMinorUnits(fee.amount));
  }
  for (const payment of payments) {
    const key = feeAllocationKey(payment.feeCategoryId, payment.paidMonth);
    balances.set(key, (balances.get(key) ?? 0) - feeMinorUnits(payment.amount));
  }

  return balances;
}

router.put("/student-ledger/:studentId/fee-start", authenticate, financeWrite, async (req, res) => {
  const schoolId = getSchoolId(req);
  const { studentId } = req.params;
  const { academicYearId, feeStartMonth: month, previousMonth, reason } = z.object({
    academicYearId: z.string().min(1), feeStartMonth: effectiveMonthInput,
    previousMonth: effectiveMonthInput, reason: z.string().trim().min(1).max(500),
  }).parse(req.body);
  await prisma.$transaction(async tx => {
    await lockBooks(tx, schoolId);
    const student = await tx.student.findFirst({
      where: { id: studentId, section: { grade: { academicYearId, academicYear: { schoolId } } } },
      select: { section: { select: { gradeId: true } }, feeStarts: feeStartSelection(academicYearId) },
    });
    if (!student) throw new AppError("Student not found in this school year.", 404);
    if (startMonthFor(student) !== previousMonth) throw new AppError("Refresh the ledger before correcting the start month.", 409);
    if (month === previousMonth) return;
    const where = { studentId, academicYearId };
    const notice = await tx.feeNotice.findFirst({
      where: { ...where, cancelledAt: null, month: { in: nepaliMonths.slice(0, month - 1) } },
    });
    if (notice) throw new AppError("Review and cancel earlier fee notices first.", 409);
    const payments = await tx.feePayment.findMany({ where: { ...where, deletedAt: null } });
    if (payments.length) {
      const assignments = await tx.studentFeeAssignment.findMany({ where });
      const overrides = await tx.studentFeeOverride.findMany({ where });
      const balances = await paymentBalances(tx, student.section.gradeId, academicYearId, assignments, overrides, payments, month);
      if ([...balances.values()].some(amount => amount < 0)) throw new AppError("This change conflicts with an existing payment.", 409);
    }
    await tx.studentFeeStart.upsert({
      where: { studentId_academicYearId: where }, create: { ...where, month }, update: { month },
    });
    await tx.auditLog.create({ data: {
      userId: req.user!.userId, action: "FEE_START_CORRECTED", entity: "Student", entityId: studentId,
      detail: { academicYearId, previousMonth: nepaliMonths[previousMonth - 1], feeStartMonth: nepaliMonths[month - 1], reason },
    } });
  });
  res.json({ success: true, data: { feeStartMonth: nepaliMonths[month - 1] } });
});

router.post("/payments/bulk", authenticate, financeWrite, async (req, res) => {
  const schema = z.object({
    studentId: z.string().min(1),
    academicYearId: z.string().min(1),
    paymentDate: z.string().min(1).max(20),
    paymentMethod: z.string().trim().max(30).optional(),
    remarks: z.string().max(500).optional(),
    noticeReference: z.string().trim().min(1).max(150).optional(),
    externalReceipt: z.string().trim().min(1).max(100).optional(),
    receivedFrom: z.string().trim().max(120).optional(),
    requestKey: z.string().regex(/^[A-Za-z0-9_-]{16,100}$/).optional(),
    items: z.array(z.object({
      feeCategoryId: z.string().min(1),
      amount: z.number().positive().max(500_000)
        .refine(value => new Prisma.Decimal(value).decimalPlaces() <= 2, "Use at most two decimal places for fees"),
      paidMonth: z.string().refine(month => nepaliMonths.includes(month), "Choose a valid fee month").optional(),
    })).min(1).max(50),
  });
  const { studentId, academicYearId, paymentDate, paymentMethod, remarks, receivedFrom, noticeReference, externalReceipt, requestKey, items } = schema.parse(req.body);
  const date = normalizeReceiptDate(paymentDate);
  assertPostingDate(date);
  const amount = items.reduce((sum, item) => sum.plus(item.amount), new Prisma.Decimal(0));
  if (!amount.greaterThan(0)) throw new AppError("The receipt total must be positive.");

  const schoolId = getSchoolId(req);
  const createdById = req.user!.userId;
  const paymentData = {
    studentId, academicYearId, paymentDate: date, paymentMethod: paymentMethod || null, remarks: remarks ?? null,
    ...(receivedFrom ? { receivedFrom } : {}),
  };
  // Prefix the key so a manually entered voucher cannot collide with a fee request.
  const postingKey = `school-fee:${requestKey ?? randomUUID()}`;
  const requestHash = createHash("sha256").update(JSON.stringify({ ...paymentData, items, noticeReference, externalReceipt })).digest("hex");
  const result = await prisma.$transaction(async tx => {
    await lockBooks(tx, schoolId);

    const prior = await tx.accountingJournal.findUnique({
      where: { schoolId_requestKey: { schoolId, requestKey: postingKey } },
      select: { requestHash: true, feeReceiptNumber: true },
    });
    if (prior) {
      if (prior.requestHash !== requestHash || !prior.feeReceiptNumber) {
        throw new AppError("This payment request was already used with different details.", 409);
      }
      return { receiptNumber: prior.feeReceiptNumber, createdCount: 0 };
    }

    const notices = await tx.feeNotice.findMany({
      where: { schoolId, studentId, academicYearId, cancelledAt: null },
      orderBy: { issuedAt: "desc" }, select: { id: true, version: true, reference: true, snapshot: true },
    });
    const selected = notices.find(n => n.reference === noticeReference);
    if (noticeReference && !selected) throw new AppError("Notice does not belong to this student and year.", 409);
    // Each payment line has one source notice. Overlapping notices share the underlying fee balance.
    const sourceByFee = new Map<string, { noticeId: string; noticeVersion: number }>();
    for (const notice of selected ? [selected, ...notices] : notices) {
      for (const key of noticeAmounts(notice.snapshot as unknown as InvoiceResult).keys()) {
        if (!sourceByFee.has(key)) sourceByFee.set(key, { noticeId: notice.id, noticeVersion: notice.version });
      }
    }
    const categoryIds = [...new Set(items.map(item => item.feeCategoryId))];
    const [student, academicYear, school, categories, overrides, assignments, payments] = await Promise.all([
      tx.student.findFirst({
        where: { id: studentId, section: { grade: { academicYear: { schoolId } } } },
        select: { ...receiptStudentSelect, feeStarts: feeStartSelection(academicYearId) },
      }),
      tx.academicYear.findFirst({ where: { id: academicYearId, schoolId }, select: { id: true } }),
      tx.school.findUniqueOrThrow({ where: { id: schoolId }, select: { ...receiptSchoolSelect, code: true } }),
      tx.feeCategory.findMany({ where: { id: { in: categoryIds }, schoolId }, select: { id: true, name: true } }),
      tx.studentFeeOverride.findMany({ where: { studentId, academicYearId } }),
      tx.studentFeeAssignment.findMany({ where: { studentId, academicYearId } }),
      tx.feePayment.findMany({
        where: { studentId, academicYearId, deletedAt: null, feeCategoryId: { in: categoryIds } },
        select: { feeCategoryId: true, paidMonth: true, amount: true },
      }),
    ]);
    if (!student || !academicYear || categories.length !== categoryIds.length) {
      throw new AppError("Student, academic year, or fee category not found in this school.", 404);
    }

    if (items.some(item => item.paidMonth && nepaliMonths.indexOf(item.paidMonth) + 1 < startMonthFor(student))) {
      throw new AppError("Cannot collect fees for months before this student's fee start.", 409);
    }
    const balances = await paymentBalances(tx, student.section.grade.id, academicYearId, assignments, overrides, payments, startMonthFor(student));
    const categoryNames = new Map(categories.map(category => [category.id, category.name]));
    for (const item of items) {
      const key = feeAllocationKey(item.feeCategoryId, item.paidMonth ?? null);
      const balance = balances.get(key) ?? 0;
      const amount = feeMinorUnits(item.amount);
      if (balance < amount) {
        const feeName = categoryNames.get(item.feeCategoryId);
        const period = item.paidMonth ? ` for ${item.paidMonth}` : "";
        throw new AppError(`${feeName}${period} has only Rs ${feeRupees(Math.max(0, balance)).toFixed(2)} due. Refresh the fee ledger before collecting.`, 409);
      }
      balances.set(key, balance - amount);
    }

    const { code, ...receiptSchool } = school;
    const receiptStudent = snapshotReceiptStudent(student);
    const prefix = code ?? schoolId.slice(-6).toUpperCase();
    const [counter] = await tx.$queryRaw<{ last_value: bigint }[]>`
      INSERT INTO receipt_counters (school_id, last_value)
      VALUES (${schoolId}, 1)
      ON CONFLICT (school_id) DO UPDATE
      SET last_value = receipt_counters.last_value + 1
      RETURNING last_value
    `;
    const receiptNumber = `RCP-${prefix}-${String(counter.last_value).padStart(6, "0")}`;
    const journal = await postFeeReceipt(tx, {
      ...paymentData, schoolId, createdById, receiptNumber,
      requestKey: postingKey, requestHash, amount,
    });
    const created = await Promise.all(items.map(item => tx.feePayment.create({
      data: {
        ...sourceByFee.get(feeAllocationKey(item.feeCategoryId, item.paidMonth ?? null)), externalReceipt,
        ...paymentData, feeCategoryId: item.feeCategoryId, amount: item.amount, paidMonth: item.paidMonth ?? null, receiptNumber,
        receiptCategoryName: categoryNames.get(item.feeCategoryId), receiptStudent, receiptSchool,
      },
    })));
    await tx.auditLog.createMany({
      data: created.map(payment => ({
        userId: createdById, action: "PAYMENT_CREATED", entity: "FeePayment", entityId: payment.id,
        detail: { receiptNumber, voucherNumber: journal.number, amount: payment.amount, paidMonth: payment.paidMonth },
        ipAddress: req.ip ?? null,
      })),
    });
    return { receiptNumber, createdCount: created.length };
  }, { timeout: 15000 });

  res.status(result.createdCount ? 201 : 200).json({
    data: {
      message: result.createdCount ? `${result.createdCount} payments recorded` : "Payment already recorded",
      receiptNumber: result.receiptNumber,
      totalAmount: amount.toNumber(),
    },
  });
});

// ─── SOFT DELETE PAYMENT ──────────────────────────────────────────────────────
router.delete("/payments/:id", authenticate, financeWrite, async (req, res) => {
  const schoolId = getSchoolId(req);
  const userId = req.user!.userId;
  const result = await prisma.$transaction(async tx => {
    await lockBooks(tx, schoolId);
    const payment = await tx.feePayment.findFirst({
      where: { id: req.params.id, academicYear: { schoolId } },
    });
    if (!payment) throw new AppError("Payment not found", 404);
    if (payment.deletedAt) throw new AppError("Payment already deleted", 400);

    const original = payment.receiptNumber ? await tx.accountingJournal.findUnique({
      where: { schoolId_feeReceiptNumber: { schoolId, feeReceiptNumber: payment.receiptNumber } },
      select: { lines: { select: { ledgerId: true, debit: true } } },
    }) : null;
    const correctionDate = todayInNepalBS();
    let reversalVoucherNumber: number | undefined;
    if (original && payment.amount > 0) {
      const amount = new Prisma.Decimal(payment.amount);
      const zero = new Prisma.Decimal(0);
      const lines = original.lines.map(line => line.debit.greaterThan(0)
        ? { ledgerId: line.ledgerId, debit: zero, credit: amount }
        : { ledgerId: line.ledgerId, debit: amount, credit: zero });
      if (payment.recognitionJournalId) {
        const [income, clearing] = await Promise.all([
          tx.accountingLedger.findUniqueOrThrow({
            where: { schoolId_feeIncomeCategoryId: { schoolId, feeIncomeCategoryId: payment.feeCategoryId } },
            select: { id: true },
          }),
          tx.accountingLedger.findUniqueOrThrow({
            where: { schoolId_feeRole: { schoolId, feeRole: "RECEIPTS_CLEARING" } },
            select: { id: true },
          }),
        ]);
        lines.push({ ledgerId: income.id, debit: amount, credit: zero }, { ledgerId: clearing.id, debit: zero, credit: amount });
      }
      const reversal = await createJournal(tx, {
        schoolId, kind: "JOURNAL", postingDate: correctionDate, createdById: userId,
        narration: `Fee correction · ${payment.receiptNumber}`,
        requestKey: `school-fee-reversal:${payment.id}`,
        requestHash: createHash("sha256").update(payment.id).digest("hex"),
        lines,
      });
      reversalVoucherNumber = reversal.number;
    }
    await tx.feePayment.update({ where: { id: payment.id }, data: { deletedAt: new Date(), correctionDate } });
    await tx.auditLog.create({
      data: {
        userId, action: "PAYMENT_DELETED", entity: "FeePayment", entityId: payment.id,
        detail: { receiptNumber: payment.receiptNumber, amount: payment.amount, ...(reversalVoucherNumber ? { reversalVoucherNumber } : {}) },
        ipAddress: req.ip ?? null,
      },
    });
    return { paymentId: payment.id, receiptNumber: payment.receiptNumber, reversalVoucherNumber };
  });
  res.json({ data: { message: "Payment corrected. The original receipt is preserved.", ...result } });
});

// ─── SECTION OVERVIEW ─────────────────────────────────────────────────────────

router.get("/section-overview", authenticate, authorize("ADMIN", "ACCOUNTANT"), async (req, res) => {
  const schoolId = getSchoolId(req);
  const { sectionId, academicYearId, currentMonth } = req.query;
  if (!sectionId || !academicYearId) throw new AppError("sectionId and academicYearId required");
  await Promise.all([
    verifySection(String(sectionId), schoolId),
    verifyAcademicYear(String(academicYearId), schoolId),
  ]);

  const monthIndex = currentMonth ? nepaliMonths.indexOf(String(currentMonth)) : 9;
  if (monthIndex === -1) throw new AppError("Invalid currentMonth");

  const [section, students] = await Promise.all([
    prisma.section.findUniqueOrThrow({ where: { id: String(sectionId) }, include: { grade: true } }),
    prisma.student.findMany({
      where: { sectionId: String(sectionId), isActive: true, status: "ACTIVE" },
      select: { id: true, name: true, rollNo: true, feeStarts: feeStartSelection(String(academicYearId)) },
      orderBy: { rollNo: "asc" },
    }),
  ]);

  const studentIds = students.map(s => s.id);

  const [structures, examRoutines, overrides, payments, allAssignments] = await Promise.all([
    prisma.feeStructure.findMany({
      where: { gradeId: section.gradeId, academicYearId: String(academicYearId) },
      include: { feeCategory: true, examType: true },
    }),
    prisma.examRoutine.findMany({ where: { gradeId: section.gradeId } }),
    prisma.studentFeeOverride.findMany({
      where: { studentId: { in: studentIds }, academicYearId: String(academicYearId) },
    }),
    prisma.feePayment.findMany({
      where: { studentId: { in: studentIds }, academicYearId: String(academicYearId), deletedAt: null },
    }),
    prisma.studentFeeAssignment.findMany({
      where: { studentId: { in: studentIds }, academicYearId: String(academicYearId) },
    }),
  ]);

  const examMonthMap = buildExamMonthMap(examRoutines);

  const overview = students.map(student => {
    const studentOverrides = overrides.filter(o => o.studentId === student.id);
    const studentPayments = payments.filter(p => p.studentId === student.id);
    const studentAssignments = allAssignments.filter(a => a.studentId === student.id);

    const obligations = feeObligations(
      structures, studentAssignments, studentOverrides, examMonthMap, startMonthFor(student),
    );
    const due = summarizeObligations(obligations, studentPayments, monthIndex);
    const totalPaid = sumFeeAmounts(studentPayments, payment => payment.amount);

    const yearBalance = summarizeObligations(obligations, studentPayments, nepaliMonths.length - 1);
    const scheduledMonths = new Set(obligations.filter(entry => entry.amount > 0).map(entry => entry.paidMonth));
    let paidUpTo = "—";
    for (const month of nepaliMonths) {
      if (yearBalance.pending.has(month)) break;
      if (scheduledMonths.has(month)) paidUpTo = month;
    }

    return {
      id: student.id,
      name: student.name,
      rollNo: student.rollNo,
      beforeFeeStart: monthIndex + 1 < startMonthFor(student),
      totalDueUpToNow: due.expected,
      totalPaid,
      balance: due.balance,
      paidAgainstDue: due.paid,
      paidUpTo,
      pendingMonths: due.pending.size,
    };
  });

  res.json({
    data: {
      grade: section.grade.name,
      section: section.name,
      currentMonth: nepaliMonths[monthIndex],
      students: overview,
    },
  });
});

// ─── STUDENT FEE LEDGER ───────────────────────────────────────────────────────

router.get("/student-ledger/:studentId", authenticate, authorize("ADMIN", "ACCOUNTANT"), async (req, res) => {
  const schoolId = getSchoolId(req);
  const { studentId } = req.params;
  const { academicYearId } = req.query;
  if (!academicYearId) throw new AppError("academicYearId required");
  await Promise.all([
    verifyStudent(studentId, schoolId),
    verifyAcademicYear(String(academicYearId), schoolId),
  ]);

  const [student, overrides, payments, individualAssignments] = await Promise.all([
    prisma.student.findUniqueOrThrow({
      where: { id: studentId },
      include: { feeStarts: feeStartSelection(String(academicYearId)), section: { include: { grade: true } } },
    }),
    prisma.studentFeeOverride.findMany({
      where: { studentId, academicYearId: String(academicYearId) },
      include: { feeCategory: { select: { id: true, name: true } } },
    }),
    prisma.feePayment.findMany({
      where: { studentId, academicYearId: String(academicYearId), deletedAt: null },
      include: { notice: { select: { reference: true } }, feeCategory: { select: { name: true } } },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    }),
    prisma.studentFeeAssignment.findMany({
      where: { studentId, academicYearId: String(academicYearId) },
      include: { feeCategory: true },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    }),
  ]);

  const gradeId = student.section.gradeId;

  // Structures and exam routines depend on gradeId from student, fetched separately
  const [gradeStructures, gradeExamRoutines] = await Promise.all([
    prisma.feeStructure.findMany({
      where: { gradeId, academicYearId: String(academicYearId) },
      include: { feeCategory: true, examType: true },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    }),
    prisma.examRoutine.findMany({ where: { gradeId }, select: { examDate: true, examTypeId: true } }),
  ]);

  const start = startMonthFor(student);
  const obligations = feeObligations(gradeStructures, individualAssignments, overrides, buildExamMonthMap(gradeExamRoutines), start);
  const allocatePayment = createFeePaymentAllocator(payments);
  const month = effectiveMonth(req.query.effectiveMonth);
  const applicableFees = rowsAtMonth([...gradeStructures, ...individualAssignments], month);
  const billedCategories = new Map(applicableFees
    .map(({ feeCategory }) => [feeCategory.id, { id: feeCategory.id, name: feeCategory.name }]));
  const scholarshipCategories = [...billedCategories.values()].sort((a, b) => a.name.localeCompare(b.name));
  const unappliedScholarships = rowsAtMonth(overrides, month)
    .filter(entry => !billedCategories.has(entry.feeCategoryId))
    .map(entry => entry.feeCategory);

  const monthGrid = nepaliMonths.map((month, idx) => {
    const categories = obligations.filter(fee => fee.paidMonth === month).map(fee => ({
      categoryId: fee.feeCategoryId,
      categoryName: fee.examName ? `${fee.category} (${fee.examName})` : fee.category,
      amount: fee.amount,
      originalAmount: fee.originalAmount,
      paid: allocatePayment(fee.feeCategoryId, month, fee.amount),
      ...(fee.frequency === "PER_EXAM" ? { isExamFee: true } : {}),
    }));
    const totalPaid = sumFeeAmounts(categories, entry => entry.paid);
    const totalDue = sumFeeAmounts(categories, entry => entry.amount);
    return {
      month, monthIndex: idx + 1, totalDue, totalPaid, categories,
      status: idx + 1 < start ? "NOT_APPLICABLE" : totalPaid >= totalDue ? "PAID" : totalPaid > 0 ? "PARTIAL" : "UNPAID",
    };
  });

  const fixedFees = obligations.filter(fee => !fee.paidMonth).map(fee => {
    const paid = allocatePayment(fee.feeCategoryId, null, fee.amount);
    return {
      categoryId: fee.feeCategoryId, categoryName: fee.category, frequency: fee.frequency,
      dueMonth: nepaliMonths[fee.dueMonth - 1], amount: fee.amount, originalAmount: fee.originalAmount,
      paid, status: paid >= fee.amount ? "PAID" : paid > 0 ? "PARTIAL" : "UNPAID",
    };
  });

  // Recent payments (20 most recent)
  const recentPayments = payments.slice(0, 20).map(p => ({
    id: p.id,
    category: p.receiptCategoryName ?? p.feeCategory.name,
    amount: p.amount,
    paidMonth: p.paidMonth,
    paymentDate: p.paymentDate,
    receiptNumber: p.receiptNumber, noticeReference: p.notice?.reference, externalReceipt: p.externalReceipt,
    paymentMethod: p.paymentMethod,
  }));

  res.json({
    data: {
      student: {
        id: student.id,
        name: student.name,
        rollNo: student.rollNo,
        className: student.section.grade.name,
        section: student.section.name,
      },
      feeStartMonth: nepaliMonths[start - 1],
      monthGrid,
      fixedFees,
      scholarshipCategories,
      unappliedScholarships,
      recentPayments,
    },
  });
});

// ─── RECEIPT ──────────────────────────────────────────────────────────────────

router.get("/receipt/:receiptNumber", authenticate, authorize("ADMIN", "ACCOUNTANT"), async (req, res) => {
  const schoolId = getSchoolId(req);
  const payments = await prisma.feePayment.findMany({
    where: { receiptNumber: req.params.receiptNumber, academicYear: { schoolId } },
    include: {
      student: { select: receiptStudentSelect },
      feeCategory: { select: { name: true } },
      academicYear: { select: { yearBS: true } },
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  if (!payments.length) throw new AppError("Receipt not found", 404);

  const first = payments[0];
  const school = first.receiptSchool ?? await prisma.school.findUnique({ where: { id: schoolId }, select: receiptSchoolSelect });
  const items = payments.map(p => ({ category: p.receiptCategoryName ?? p.feeCategory.name, amount: p.amount, paidMonth: p.paidMonth }));
  const corrections = payments.flatMap((payment, index) => payment.deletedAt ? [{
    ...items[index], date: payment.correctionDate,
  }] : []);
  const totalAmount = payments.reduce((sum, p) => sum.plus(p.amount), new Prisma.Decimal(0)).toNumber();
  res.json({
    data: {
      printAllowed: !first.externalReceipt && process.env.FEE_RECEIPT_PRINTING !== "disabled",
      externalReceipt: first.externalReceipt,
      receiptNumber: req.params.receiptNumber, school: school ?? {}, student: receiptStudentDetails(first),
      paymentDate: first.paymentDate, paymentMethod: first.paymentMethod, remarks: first.remarks, receivedFrom: first.receivedFrom,
      items, totalAmount, corrections, ...feeReceiptTiming(payments),
    },
  });
});

// ─── MONTHS ───────────────────────────────────────────────────────────────────

router.get("/months", authenticate, authorize("ADMIN", "ACCOUNTANT"), (_req, res) => {
  // Returns a plain array — mobile client expects string[]
  res.json({ data: nepaliMonths });
});

// ─── INVOICE ──────────────────────────────────────────────────────────────────

// GET /api/fees/invoice/:studentId
// Returns grouped fee items: arrears (mandatory) + current month + other + advance support data.
router.get("/invoice/:studentId", authenticate, authorize("ADMIN", "ACCOUNTANT"), async (req, res) => {
  const schoolId = getSchoolId(req);
  const { academicYearId, month } = req.query;
  if (!academicYearId || !month) throw new AppError("academicYearId and month required");
  await verifyStudent(req.params.studentId, schoolId);
  await verifyAcademicYear(String(academicYearId), schoolId);

  const invoice = await buildInvoice(req.params.studentId, String(academicYearId), String(month));
  const school = await prisma.school.findFirst({ where: { id: schoolId } });

  res.json({ data: { school: school ? sanitizeSchool(school) : {}, ...invoice } });
});

// ─── INVOICES BULK ────────────────────────────────────────────────────────────

// GET /api/fees/invoices-bulk
// FIX: was using fragile internal HTTP self-fetch — now calls buildInvoice directly.
router.get("/invoices-bulk", authenticate, authorize("ADMIN", "ACCOUNTANT"), async (req, res) => {
  const schoolId = getSchoolId(req);
  const { sectionId, academicYearId, month } = req.query;
  if (!sectionId || !academicYearId || !month) {
    throw new AppError("sectionId, academicYearId, and month required");
  }
  await Promise.all([
    verifySection(String(sectionId), schoolId),
    verifyAcademicYear(String(academicYearId), schoolId),
  ]);

  const students = await prisma.student.findMany({
    where: { sectionId: String(sectionId), isActive: true, status: "ACTIVE" },
    orderBy: { rollNo: "asc" },
  });

  const results = await Promise.allSettled(
    students.map(student => buildInvoice(student.id, String(academicYearId), String(month)))
  );

  const invoices = results
    .filter((r): r is PromiseFulfilledResult<InvoiceResult> => r.status === "fulfilled")
    .map(r => r.value).filter(invoice => !invoice.beforeFeeStart);

  const failed = results.filter(r => r.status === "rejected").length;
  if (failed > 0) logger.warn({ failed }, "Invoice(s) failed to generate");

  res.json({ data: invoices });
});

export default router;