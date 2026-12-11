import { applyDiscount, buildExamMonthMap, nepaliMonths, feeObligations, summarizeObligations, createFeePaymentAllocator } from "../services/feeObligations.service";
import { normalizeReceiptDate } from "../services/feeReceiptDate.service";
import type { Prisma } from "@prisma/client";
import { Router } from "express";
import { z } from "zod";
import prisma from "../utils/prisma";
import { authenticate, authorize, getSchoolId } from "../middleware/auth";
import { AppError } from "../middleware/errorHandler";
import { verifyAcademicYear, verifyGrade, verifySection, verifyStudent, verifyFeeCategory, verifyExamType } from "../utils/schoolScope";
import { logAudit } from "../utils/audit";
import logger from "../utils/logger";
import { sanitizeSchool } from "../utils/sanitizeSchool";

const router = Router();
const financeWrite = authorize("ACCOUNTANT");

function orderedExamFees<T extends { frequency: string; examType: { displayOrder: number; id: string } | null }>(structures: T[]): T[] {
  return structures.filter(fee => fee.frequency === "PER_EXAM" && fee.examType)
    .sort((left, right) => (left.examType!.displayOrder - right.examType!.displayOrder)
      || left.examType!.id.localeCompare(right.examType!.id));
}

// ─── Shared invoice builder ───────────────────────────────────────────────────
//
// Used by both GET /invoice/:studentId and GET /invoices-bulk so the logic
// lives in exactly one place.

type FeeItem = {
  feeCategoryId: string;
  category: string;
  amount: number;
  paidMonth?: string;
};

type InvoiceResult = {
  student: { name: string; nameNp: string | null; className: string; section: string; rollNo: number | null };
  month: string;
  yearBS: string;
  arrearItems: FeeItem[];
  currentItems: FeeItem[];
  otherItems: FeeItem[];
  monthlyRates: { feeCategoryId: string; category: string; amount: number }[];
  advanceMonths: string[];
  totalArrears: number;
  totalCurrent: number;
  totalOther: number;
  grandTotal: number;
};

async function buildInvoice(
  studentId: string,
  academicYearId: string,
  month: string,
): Promise<InvoiceResult> {
  const monthIndex = nepaliMonths.indexOf(month);
  if (monthIndex === -1) throw new AppError("Invalid month");

  // Fetch everything in parallel
  const [student, academicYear, overrides, payments, individualAssignments] = await Promise.all([
    prisma.student.findUniqueOrThrow({
      where: { id: studentId },
      include: { section: { include: { grade: true } } },
    }),
    prisma.academicYear.findUnique({ where: { id: academicYearId } }),
    prisma.studentFeeOverride.findMany({ where: { studentId, academicYearId } }),
    prisma.feePayment.findMany({ where: { studentId, academicYearId, deletedAt: null } }),
    prisma.studentFeeAssignment.findMany({
      where: { studentId, academicYearId },
      include: { feeCategory: true },
    }),
  ]);

  const gradeId = student.section.gradeId;

  // These need gradeId from student, so fetch after
  const [structures, examRoutines] = await Promise.all([
    prisma.feeStructure.findMany({
      where: { gradeId, academicYearId },
      include: { feeCategory: true, examType: true },
    }),
    prisma.examRoutine.findMany({ where: { gradeId } }),
  ]);

  const examMonthMap = buildExamMonthMap(examRoutines);

  // ── Convenience ────────────────────────────────────────────────────────────

  const overridesByCategory = new Map(overrides.map(entry => [entry.feeCategoryId, entry]));
  const effectiveAmount = ({ amount, feeCategoryId }: { amount: number; feeCategoryId: string }): number =>
    applyDiscount(amount, overridesByCategory.get(feeCategoryId));

  const paidForCategory = (feeCategoryId: string, paidMonth: string | null): number =>
    payments
      .filter(p =>
        p.feeCategoryId === feeCategoryId &&
        (p.paidMonth || null) === paidMonth,
      )
      .reduce((sum, p) => sum + p.amount, 0);

  // ── 1. Arrear items — unpaid monthly fees for months BEFORE selected ────────

  const arrearItems: FeeItem[] = [];
  let totalArrears = 0;

  for (const s of structures.filter(s => s.frequency === "MONTHLY")) {
    const amount = effectiveAmount(s);
    for (let m = 0; m < monthIndex; m++) {
      const mName = nepaliMonths[m];
      const paid = paidForCategory(s.feeCategoryId, mName);
      if (paid < amount) {
        const remaining = Math.round(amount - paid);
        arrearItems.push({ feeCategoryId: s.feeCategoryId, category: s.feeCategory.name, amount: remaining, paidMonth: mName });
        totalArrears += remaining;
      }
    }
  }

  // Individual monthly assignments — arrears
  for (const a of individualAssignments.filter(a => a.frequency === "MONTHLY")) {
    const amount = effectiveAmount(a);
    for (let m = 0; m < monthIndex; m++) {
      const mName = nepaliMonths[m];
      const paid = paidForCategory(a.feeCategoryId, mName);
      if (paid < amount) {
        const remaining = Math.round(amount - paid);
        arrearItems.push({ feeCategoryId: a.feeCategoryId, category: a.feeCategory.name, amount: remaining, paidMonth: mName });
        totalArrears += remaining;
      }
    }
  }

  // ── 2. Current month items ──────────────────────────────────────────────────

  const currentItems: FeeItem[] = [];
  let totalCurrent = 0;

  for (const s of structures.filter(s => s.frequency === "MONTHLY")) {
    const amount = effectiveAmount(s);
    const paid = paidForCategory(s.feeCategoryId, month);
    if (paid < amount) {
      const remaining = Math.round(amount - paid);
      currentItems.push({ feeCategoryId: s.feeCategoryId, category: s.feeCategory.name, amount: remaining, paidMonth: month });
      totalCurrent += remaining;
    }
  }

  // Individual monthly assignments — current month
  for (const a of individualAssignments.filter(a => a.frequency === "MONTHLY")) {
    const amount = effectiveAmount(a);
    const paid = paidForCategory(a.feeCategoryId, month);
    if (paid < amount) {
      const remaining = Math.round(amount - paid);
      currentItems.push({ feeCategoryId: a.feeCategoryId, category: a.feeCategory.name, amount: remaining, paidMonth: month });
      totalCurrent += remaining;
    }
  }

  // ── 3. Other items — annual, one-time, and exam fees ───────────────────────

  const otherItems: FeeItem[] = [];
  let totalOther = 0;

  for (const s of structures.filter(s => s.frequency === "ANNUAL" || s.frequency === "ONE_TIME")) {
    const amount = effectiveAmount(s);
    const paid = paidForCategory(s.feeCategoryId, null);
    if (paid < amount) {
      const remaining = Math.round(amount - paid);
      otherItems.push({ feeCategoryId: s.feeCategoryId, category: s.feeCategory.name, amount: remaining });
      totalOther += remaining;
    }
  }

  const allocatePayment = createFeePaymentAllocator(payments);
  for (const recurring of structures.filter(fee => fee.frequency === "MONTHLY")) {
    for (const dueMonth of nepaliMonths.slice(0, monthIndex + 1)) {
      allocatePayment(recurring.feeCategoryId, dueMonth, Math.round(effectiveAmount(recurring)));
    }
  }
  for (const s of orderedExamFees(structures)) {
    const examMonth = examMonthMap[s.examTypeId!];
    if (!examMonth || examMonth > monthIndex + 1) continue;
    const paidMonth = nepaliMonths[examMonth - 1];
    const amount = Math.round(effectiveAmount(s));
    const remaining = amount - allocatePayment(s.feeCategoryId, paidMonth, amount);
    if (remaining > 0) {
      otherItems.push({
        feeCategoryId: s.feeCategoryId,
        category: `${s.feeCategory.name} (${s.examType?.name})`,
        amount: remaining,
        paidMonth,
      });
      totalOther += remaining;
    }
  }

  // Individual annual/one-time assignments
  for (const a of individualAssignments.filter(a => a.frequency === "ANNUAL" || a.frequency === "ONE_TIME")) {
    const amount = effectiveAmount(a);
    const paid = paidForCategory(a.feeCategoryId, null);
    if (paid < amount) {
      const remaining = Math.round(amount - paid);
      otherItems.push({ feeCategoryId: a.feeCategoryId, category: a.feeCategory.name, amount: remaining });
      totalOther += remaining;
    }
  }

  // ── 4. Monthly rates — for advance calculation on the client ───────────────

  const monthlyRates = structures
    .filter(s => s.frequency === "MONTHLY")
    .map(s => ({
      feeCategoryId: s.feeCategoryId,
      category: s.feeCategory.name,
      amount: Math.round(effectiveAmount(s)),
    }));

  // Include individual monthly assignments in rates
  for (const a of individualAssignments.filter(a => a.frequency === "MONTHLY")) {
    monthlyRates.push({
      feeCategoryId: a.feeCategoryId,
      category: a.feeCategory.name,
      amount: Math.round(effectiveAmount(a)),
    });
  }

  // ── 5. Advance months — upcoming unpaid months remaining in the year ────────

  const advanceMonths: string[] = [];
  for (let m = monthIndex + 1; m < nepaliMonths.length; m++) {
    const mName = nepaliMonths[m];
    const gradeFullyPaid = structures
      .filter(s => s.frequency === "MONTHLY")
      .every(s => paidForCategory(s.feeCategoryId, mName) >= effectiveAmount(s));
    const individualFullyPaid = individualAssignments
      .filter(a => a.frequency === "MONTHLY")
      .every(a => paidForCategory(a.feeCategoryId, mName) >= effectiveAmount(a));
    if (!gradeFullyPaid || !individualFullyPaid) advanceMonths.push(mName);
  }

  return {
    student: {
      name: student.name,
      nameNp: student.nameNp,
      className: student.section.grade.name,
      section: student.section.name,
      rollNo: student.rollNo,
    },
    month,
    yearBS: academicYear?.yearBS ?? "",
    arrearItems,
    currentItems,
    otherItems,
    monthlyRates,
    advanceMonths,
    totalArrears,
    totalCurrent,
    totalOther,
    grandTotal: totalArrears + totalCurrent + totalOther,
    // Note: advance is calculated on the client from monthlyRates + advanceMonths
  };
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
  const where: any = {};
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
  res.json({ data: structures });
});

const structureEntry = z.object({
  feeCategoryId: z.string().min(1),
  amount: z.number().min(0).max(500_000),
  frequency: z.enum(["MONTHLY", "ANNUAL", "ONE_TIME", "PER_EXAM"]),
  examTypeId: z.string().optional(),
}).refine(entry => entry.frequency !== "PER_EXAM" || Boolean(entry.examTypeId), {
  message: "Select an exam for each per-exam fee",
  path: ["examTypeId"],
});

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

// Nullable exam IDs do not participate in a PostgreSQL unique match. Serialize
// single-entry updates and bulk replacements for the same grade.
async function lockStructureGrade(tx: Prisma.TransactionClient, gradeId: string) {
  await tx.$queryRaw`SELECT id FROM grades WHERE id = ${gradeId} FOR UPDATE`;
}

router.post("/structure", authenticate, financeWrite, async (req, res) => {
  const { academicYearId, gradeId } = structureScope.parse(req.body);
  const { feeCategoryId, amount, frequency, examTypeId } = structureEntry.parse(req.body);
  await verifyStructureReferences(getSchoolId(req), academicYearId, gradeId, [{ feeCategoryId, amount, frequency, examTypeId }]);

  const key = { academicYearId, gradeId, feeCategoryId, examTypeId: examTypeId || null };
  const include = {
    feeCategory: { select: { id: true, name: true } },
    examType: { select: { id: true, name: true } },
  };
  const structure = await prisma.$transaction(async tx => {
    await lockStructureGrade(tx, gradeId);
    const existing = await tx.feeStructure.findFirst({ where: key, orderBy: { id: "asc" }, select: { id: true } });
    if (existing) return tx.feeStructure.update({ where: { id: existing.id }, data: { amount, frequency }, include });
    return tx.feeStructure.create({ data: { ...key, amount, frequency }, include });
  });

  res.status(201).json({ data: structure });
});

router.post("/structure/bulk", authenticate, financeWrite, async (req, res) => {
  const { academicYearId, gradeId, entries } = structureScope.extend({
    entries: z.array(structureEntry).max(50),
  }).parse(req.body);
  const structureKeys = new Set(entries.map(({ feeCategoryId, examTypeId }) => JSON.stringify([feeCategoryId, examTypeId || null])));
  if (structureKeys.size !== entries.length) throw new AppError("Duplicate fees in this grade’s structure");
  await verifyStructureReferences(getSchoolId(req), academicYearId, gradeId, entries);

  await prisma.$transaction(async tx => {
    await lockStructureGrade(tx, gradeId);
    await tx.feeStructure.deleteMany({ where: { academicYearId, gradeId } });
    if (entries.length) {
      await tx.feeStructure.createMany({
        data: entries.map(({ feeCategoryId, amount, frequency, examTypeId }) => ({
          feeCategoryId, amount, frequency, gradeId, academicYearId, examTypeId: examTypeId || null,
        })),
      });
    }
  });
  res.status(201).json({ data: { message: `${entries.length} fee structure entries saved` } });
});

router.delete("/structure/:id", authenticate, financeWrite, async (req, res) => {
  const schoolId = getSchoolId(req);
  const structure = await prisma.feeStructure.findUnique({ where: { id: req.params.id }, select: { gradeId: true } });
  if (!structure) throw new AppError("Fee structure not found", 404);
  await verifyGrade(structure.gradeId, schoolId);
  await prisma.feeStructure.delete({ where: { id: req.params.id } });
  res.json({ data: { message: "Deleted" } });
});

// ─── OVERRIDES (Scholarships) ─────────────────────────────────────────────────

router.get("/overrides", authenticate, authorize("ADMIN", "ACCOUNTANT"), async (req, res) => {
  const schoolId = getSchoolId(req);
  const { studentId, academicYearId } = req.query;
  const where: any = {};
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
  res.json({ data: overrides });
});

router.post("/overrides", authenticate, financeWrite, async (req, res) => {
  const schema = z.object({
    studentId: z.string().min(1),
    feeCategoryId: z.string().min(1),
    academicYearId: z.string().min(1),
    discountType: z.enum(["FLAT", "PERCENTAGE"]),
    overrideAmount: z.number().min(0).max(500_000).optional(),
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
  const categoryScope = { academicYearId: data.academicYearId, feeCategoryId: data.feeCategoryId };
  const [scheduledFee, individualFee] = await Promise.all([
    prisma.feeStructure.findFirst({
      where: { ...categoryScope, grade: { sections: { some: { id: student.sectionId } } } },
      select: { id: true },
    }),
    prisma.studentFeeAssignment.findFirst({
      where: { ...categoryScope, studentId: student.id }, select: { id: true },
    }),
  ]);
  if (!scheduledFee && !individualFee) {
    throw new AppError("Choose a fee billed to this student, such as Tuition Fee or an assigned individual fee.");
  }
  const override = await prisma.studentFeeOverride.upsert({
    where: {
      studentId_feeCategoryId_academicYearId: {
        studentId: data.studentId,
        feeCategoryId: data.feeCategoryId,
        academicYearId: data.academicYearId,
      },
    },
    update: {
      discountType: data.discountType,
      overrideAmount: data.overrideAmount ?? 0,
      discountPercent: data.discountPercent ?? null,
      reason: data.reason ?? null,
    },
    create: {
      studentId: data.studentId,
      feeCategoryId: data.feeCategoryId,
      academicYearId: data.academicYearId,
      discountType: data.discountType,
      overrideAmount: data.overrideAmount ?? 0,
      discountPercent: data.discountPercent ?? null,
      reason: data.reason ?? null,
    },
  });
  res.json({ data: override });
});

router.delete("/overrides/:id", authenticate, financeWrite, async (req, res) => {
  const schoolId = getSchoolId(req);
  const override = await prisma.studentFeeOverride.findUnique({ where: { id: req.params.id }, select: { studentId: true } });
  if (!override) throw new AppError("Override not found", 404);
  await verifyStudent(override.studentId, schoolId);
  await prisma.studentFeeOverride.delete({ where: { id: req.params.id } });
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
  res.json({ data: assignments });
});

router.post("/assignments", authenticate, financeWrite, async (req, res) => {
  const schoolId = getSchoolId(req);
  const schema = z.object({
    studentId: z.string().min(1),
    feeCategoryId: z.string().min(1),
    academicYearId: z.string().min(1),
    amount: z.number().min(0).max(500_000),
    frequency: z.enum(["MONTHLY", "ANNUAL", "ONE_TIME"]),
  });
  const data = schema.parse(req.body);
  await Promise.all([
    verifyStudent(data.studentId, schoolId),
    verifyFeeCategory(data.feeCategoryId, schoolId),
    verifyAcademicYear(data.academicYearId, schoolId),
  ]);

  // Prevent assigning a category that already exists at the grade level
  const student = await prisma.student.findUniqueOrThrow({
    where: { id: data.studentId },
    select: { section: { select: { gradeId: true } } },
  });
  const gradeStructure = await prisma.feeStructure.findFirst({
    where: { gradeId: student.section.gradeId, academicYearId: data.academicYearId, feeCategoryId: data.feeCategoryId },
  });
  if (gradeStructure) throw new AppError("This fee category is already assigned at the grade level. Use Fee Structure tab instead.");

  const assignment = await prisma.studentFeeAssignment.upsert({
    where: {
      studentId_feeCategoryId_academicYearId: {
        studentId: data.studentId,
        feeCategoryId: data.feeCategoryId,
        academicYearId: data.academicYearId,
      },
    },
    create: {
      studentId: data.studentId,
      feeCategoryId: data.feeCategoryId,
      academicYearId: data.academicYearId,
      amount: data.amount,
      frequency: data.frequency,
    },
    update: { amount: data.amount, frequency: data.frequency },
    include: { feeCategory: { select: { id: true, name: true } } },
  });
  res.status(201).json({ data: assignment });
});

router.delete("/assignments/:id", authenticate, financeWrite, async (req, res) => {
  const schoolId = getSchoolId(req);
  const assignment = await prisma.studentFeeAssignment.findUnique({ where: { id: req.params.id }, select: { studentId: true } });
  if (!assignment) throw new AppError("Assignment not found", 404);
  await verifyStudent(assignment.studentId, schoolId);
  await prisma.studentFeeAssignment.delete({ where: { id: req.params.id } });
  res.json({ data: { message: "Removed" } });
});

// ─── PAYMENTS ─────────────────────────────────────────────────────────────────

router.get("/payments", authenticate, authorize("ADMIN", "ACCOUNTANT"), async (req, res) => {
  const schoolId = getSchoolId(req);
  const { studentId, academicYearId, page = "1", limit = "100" } = req.query;
  const where: any = { deletedAt: null };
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

router.post("/payments/bulk", authenticate, financeWrite, async (req, res) => {
  const schema = z.object({
    studentId: z.string().min(1),
    academicYearId: z.string().min(1),
    paymentDate: z.string().min(1).max(20),
    paymentMethod: z.string().max(30).optional(),
    remarks: z.string().max(500).optional(),
    items: z.array(z.object({
      feeCategoryId: z.string().min(1),
      amount: z.number().min(0).max(500_000),
      paidMonth: z.string().max(30).optional(),
    })).min(1).max(50),
  });
  const { studentId, academicYearId, paymentDate, paymentMethod, remarks, items } = schema.parse(req.body);

  if (items.length === 0) throw new AppError("At least one payment item required");

  const schoolId = getSchoolId(req);
  await Promise.all([
    verifyStudent(studentId, schoolId),
    verifyAcademicYear(academicYearId, schoolId),
  ]);

  // Atomic per-school receipt generation.
  // Uses the school's short code (e.g. "GHS") as the receipt prefix.
  // Falls back to last 6 chars of schoolId if no code is set yet.
  // Receipt format: RCP-GHS-000001
  const school = await prisma.school.findUnique({ where: { id: schoolId }, select: { code: true } });
  const schoolPrefix = school?.code ?? schoolId.slice(-6).toUpperCase();

  const { created, receiptNumber } = await prisma.$transaction(async (tx) => {
    // Upsert ensures the counter row exists even for brand-new schools
    await tx.$executeRaw`
      INSERT INTO receipt_counters (school_id, last_value)
      VALUES (${schoolId}, 0)
      ON CONFLICT (school_id) DO NOTHING
    `;
    // Lock the row and increment atomically
    const rows = await tx.$queryRaw<{ last_value: bigint | number }[]>`
      UPDATE receipt_counters
      SET last_value = last_value + 1
      WHERE school_id = ${schoolId}
      RETURNING last_value
    `;
    if (!rows || rows.length === 0) {
      throw new AppError("Failed to generate receipt number — receipt counter row missing", 500);
    }
    const lastValue = Number(rows[0].last_value);
    const receipt = `RCP-${schoolPrefix}-${String(lastValue).padStart(6, "0")}`;

    const results = [];
    for (const item of items) {
      const p = await tx.feePayment.create({
        data: {
          studentId,
          feeCategoryId: item.feeCategoryId,
          academicYearId,
          amount: item.amount,
          paidMonth: item.paidMonth ?? null,
          receiptNumber: receipt,
          paymentDate: normalizeReceiptDate(paymentDate),
          paymentMethod: paymentMethod ?? null,
          remarks: remarks ?? null,
        },
      });
      results.push(p);
    }

    return { created: results, receiptNumber: receipt };
  });

  const userId = req.user!.userId;
  for (const p of created) {
    await logAudit({
      userId,
      action: "PAYMENT_CREATED",
      entity: "FeePayment",
      entityId: p.id,
      detail: { receiptNumber, amount: p.amount, paidMonth: p.paidMonth },
      ipAddress: req.ip,
    });
  }
  res.status(201).json({
    data: {
      message: `${created.length} payments recorded`,
      receiptNumber,
      totalAmount: items.reduce((s, i) => s + i.amount, 0),
    },
  });
});

// ─── SOFT DELETE PAYMENT ──────────────────────────────────────────────────────
router.delete("/payments/:id", authenticate, financeWrite, async (req, res) => {
  const schoolId = getSchoolId(req);
  const payment = await prisma.feePayment.findUnique({ where: { id: req.params.id } });
  if (!payment) throw new AppError("Payment not found", 404);
  if (payment.deletedAt) throw new AppError("Payment already deleted", 400);
  await verifyStudent(payment.studentId, schoolId);
  await prisma.feePayment.update({
    where: { id: req.params.id },
    data: { deletedAt: new Date() },
  });
  await logAudit({
    userId: req.user!.userId,
    action: "PAYMENT_DELETED",
    entity: "FeePayment",
    entityId: req.params.id,
    detail: { receiptNumber: payment.receiptNumber, amount: payment.amount },
    ipAddress: req.ip,
  });
  res.json({
    data: {
      message: "Payment soft-deleted. Record preserved for audit trail.",
      paymentId: req.params.id,
      receiptNumber: payment.receiptNumber,
    },
  });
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
      structures, studentAssignments, new Map(studentOverrides.map(entry => [entry.feeCategoryId, entry])), examMonthMap,
    );
    const due = summarizeObligations(obligations, studentPayments, monthIndex);
    const totalPaid = studentPayments.reduce((sum, payment) => sum + payment.amount, 0);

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
      totalDueUpToNow: due.expected,
      totalPaid: Math.round(totalPaid),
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
      include: { section: { include: { grade: true } } },
    }),
    prisma.studentFeeOverride.findMany({
      where: { studentId, academicYearId: String(academicYearId) },
      include: { feeCategory: { select: { id: true, name: true } } },
    }),
    prisma.feePayment.findMany({
      where: { studentId, academicYearId: String(academicYearId), deletedAt: null },
      orderBy: { createdAt: "desc" },
    }),
    prisma.studentFeeAssignment.findMany({
      where: { studentId, academicYearId: String(academicYearId) },
      include: { feeCategory: true },
    }),
  ]);

  const gradeId = student.section.gradeId;

  // Structures and exam routines depend on gradeId from student, fetched separately
  const [gradeStructures, gradeExamRoutines] = await Promise.all([
    prisma.feeStructure.findMany({
      where: { gradeId, academicYearId: String(academicYearId) },
      include: { feeCategory: true, examType: true },
    }),
    prisma.examRoutine.findMany({ where: { gradeId }, select: { examDate: true, examTypeId: true } }),
  ]);

  const examMonthMap = buildExamMonthMap(gradeExamRoutines);
  const monthlyFees = gradeStructures.filter(s => s.frequency === "MONTHLY");
  const examFeeStructures = orderedExamFees(gradeStructures);
  const overridesByCategory = new Map(overrides.map(entry => [entry.feeCategoryId, entry]));
  const allocatePayment = createFeePaymentAllocator(payments);
  const billedCategories = new Map([...gradeStructures, ...individualAssignments]
    .map(({ feeCategory }) => [feeCategory.id, { id: feeCategory.id, name: feeCategory.name }]));
  const scholarshipCategories = [...billedCategories.values()].sort((a, b) => a.name.localeCompare(b.name));
  const unappliedScholarships = overrides
    .filter(entry => !billedCategories.has(entry.feeCategoryId))
    .map(entry => entry.feeCategory);

  function ledgerAmounts(fee: { amount: number; feeCategoryId: string }) {
    return {
      originalAmount: Math.round(fee.amount),
      amount: Math.round(applyDiscount(fee.amount, overridesByCategory.get(fee.feeCategoryId))),
    };
  }

  const monthGrid = nepaliMonths.map((month, idx) => {
    const monthNum = idx + 1;
    const categories: {
      categoryId: string;
      categoryName: string;
      amount: number;
      originalAmount: number;
      paid: number;
      isExamFee?: boolean;
    }[] = [];

    // Monthly fees
    for (const s of monthlyFees) {
      const { amount, originalAmount } = ledgerAmounts(s);
      const paid = allocatePayment(s.feeCategoryId, month, amount);
      categories.push({ categoryId: s.feeCategoryId, categoryName: s.feeCategory.name, amount, originalAmount, paid });
    }

    // Exam fees — only in the month the exam occurs
    for (const s of examFeeStructures) {
      if (!s.examTypeId) continue;
      if (examMonthMap[s.examTypeId] !== monthNum) continue;

      const { amount, originalAmount } = ledgerAmounts(s);
      const paid = allocatePayment(s.feeCategoryId, month, amount);
      categories.push({
        categoryId: s.feeCategoryId,
        categoryName: `${s.feeCategory.name} (${s.examType?.name})`,
        amount,
        originalAmount,
        paid,
        isExamFee: true,
      });
    }

    // Individual monthly assignments (hostel, food, etc.)
    for (const a of individualAssignments.filter(a => a.frequency === "MONTHLY")) {
      const { amount, originalAmount } = ledgerAmounts(a);
      const paid = allocatePayment(a.feeCategoryId, month, amount);
      categories.push({ categoryId: a.feeCategoryId, categoryName: a.feeCategory.name, amount, originalAmount, paid });
    }

    const totalPaid = categories.reduce((s, c) => s + c.paid, 0);
    const totalDue = categories.reduce((sum, entry) => sum + entry.amount, 0);
    return {
      month,
      monthIndex: monthNum,
      totalDue,
      totalPaid,
      status: totalPaid >= totalDue ? "PAID" : totalPaid > 0 ? "PARTIAL" : "UNPAID",
      categories,
    };
  });

  // Annual / one-time fees
  const fixedFees = gradeStructures
    .filter(s => s.frequency === "ANNUAL" || s.frequency === "ONE_TIME")
    .map(s => {
      const { amount, originalAmount } = ledgerAmounts(s);
      // Fixed fees have no paidMonth
      const paid = payments
        .filter(p => p.feeCategoryId === s.feeCategoryId && !p.paidMonth)
        .reduce((sum, p) => sum + p.amount, 0);
      return {
        categoryId: s.feeCategoryId,
        categoryName: s.feeCategory.name,
        frequency: s.frequency,
        amount,
        originalAmount,
        paid: Math.round(paid),
        status: paid >= amount ? "PAID" : paid > 0 ? "PARTIAL" : "UNPAID",
      };
    });

  // Individual annual/one-time assignments
  for (const a of individualAssignments.filter(a => a.frequency === "ANNUAL" || a.frequency === "ONE_TIME")) {
    const { amount, originalAmount } = ledgerAmounts(a);
    const paid = payments
      .filter(p => p.feeCategoryId === a.feeCategoryId && !p.paidMonth)
      .reduce((sum, p) => sum + p.amount, 0);
    fixedFees.push({
      categoryId: a.feeCategoryId,
      categoryName: a.feeCategory.name,
      frequency: a.frequency,
      amount,
      originalAmount,
      paid: Math.round(paid),
      status: paid >= amount ? "PAID" : paid > 0 ? "PARTIAL" : "UNPAID",
    });
  }

  // Recent payments (20 most recent)
  const recentPayments = payments.slice(0, 20).map(p => ({
    id: p.id,
    category: gradeStructures.find(s => s.feeCategoryId === p.feeCategoryId)?.feeCategory.name
      ?? individualAssignments.find(a => a.feeCategoryId === p.feeCategoryId)?.feeCategory.name
      ?? "Unknown",
    amount: p.amount,
    paidMonth: p.paidMonth,
    paymentDate: p.paymentDate,
    receiptNumber: p.receiptNumber,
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
  // Scope the lookup by schoolId upfront so we never fetch another school's
  // receipt. With the global sequence this cannot happen anyway, but this
  // is defence-in-depth and makes the access-denied branch unreachable.
  const [payments, school] = await Promise.all([
    prisma.feePayment.findMany({
      where: {
        receiptNumber: req.params.receiptNumber,
        deletedAt: null,
        student: { section: { grade: { academicYear: { schoolId } } } },
      },
      include: {
        student: { include: { section: { include: { grade: { include: { academicYear: { select: { schoolId: true } } } } } } } },
        feeCategory: true,
      },
    }),
    prisma.school.findFirst({ where: { id: schoolId } }),
  ]);

  if (payments.length === 0) throw new AppError("Receipt not found", 404);
  // Verify the receipt belongs to the requesting user's school
  const ownerSchoolId = payments[0].student.section.grade.academicYear.schoolId;
  if (ownerSchoolId !== schoolId) throw new AppError("Receipt not found or access denied", 404);

  const first = payments[0];
  res.json({
    data: {
      receiptNumber: req.params.receiptNumber,
      school: school ? sanitizeSchool(school) : {},
      student: {
        name: first.student.name,
        className: first.student.section.grade.name,
        section: first.student.section.name,
        rollNo: first.student.rollNo,
      },
      paymentDate: first.paymentDate,
      paymentMethod: first.paymentMethod,
      remarks: first.remarks,
      items: payments.map(p => ({ category: p.feeCategory.name, amount: p.amount, paidMonth: p.paidMonth })),
      totalAmount: payments.reduce((s, p) => s + p.amount, 0),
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
    .map(r => r.value);

  const failed = results.filter(r => r.status === "rejected").length;
  if (failed > 0) logger.warn({ failed }, "Invoice(s) failed to generate");

  res.json({ data: invoices });
});

export default router;