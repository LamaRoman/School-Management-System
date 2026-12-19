import { rowsAtMonth } from "../fees/feeTimeline.service";
import { Router } from "express";
import { Prisma } from "@prisma/client";
import { receiptStudentDetails, receiptStudentSelect } from "../fees/feeReceiptSnapshot.service";
import prisma from "../../utils/prisma";
import { authenticate, authorize, getSchoolId } from "../auth/auth";
import { feeStartSelection, startMonthFor, buildExamMonthMap, feeObligations, feeMinorUnits, feeRupees, groupByKey, nepaliMonths, summarizeObligations, sumFeeAmounts } from "../fees/feeObligations.service";
import { addDaysBS } from "../calendar/bsRange.service";
import { countReceipts, normalizeReceiptDate, receiptDateVariants, todayInNepalBS } from "../fees/feeReceiptDate.service";
import { verifyAcademicYear } from "../schools/schoolScope";

const router = Router();

const ADMIN_OR_ACCOUNTANT = authorize("ADMIN", "ACCOUNTANT");
const issuedPayments: Prisma.FeePaymentWhereInput = { OR: [{ deletedAt: null }, { correctionDate: { not: null } }] };


// Cash metrics follow the payment date and include receipts against older fee obligations.
router.get("/dashboard-collections", authenticate, ADMIN_OR_ACCOUNTANT, async (req, res) => {
  const schoolId = getSchoolId(req);
  const today = todayInNepalBS();
  const dates = Array.from({ length: 7 }, (_, index) => addDaysBS(today, index - 6));
  const yesterday = dates[5];
  const currentYear = today.slice(0, 4);
  const school = { academicYear: { schoolId } };
  const dateVariants = dates.flatMap(receiptDateVariants);
  const yearPrefix = `${currentYear}%`;
  type DailyMoney = { date: string; method: string | null; amount: Prisma.Decimal };
  const [receipts, dailyPayments, corrections] = await Promise.all([
    prisma.$queryRaw<DailyMoney[]>`
      SELECT p.payment_date AS date, p.payment_method AS method, SUM(ROUND(p.amount::numeric, 2)) AS amount
      FROM fee_payments p JOIN academic_years y ON y.id = p.academic_year_id
      WHERE y.school_id = ${schoolId}
        AND (p.deleted_at IS NULL OR p.correction_date IS NOT NULL)
        AND (p.payment_date LIKE ${yearPrefix} OR p.payment_date IN (${Prisma.join(dateVariants)}))
      GROUP BY p.payment_date, p.payment_method
    `,
    prisma.feePayment.findMany({
      where: { ...school, ...issuedPayments, paymentDate: { in: [today, yesterday].flatMap(receiptDateVariants) } },
      select: { id: true, receiptNumber: true, paymentDate: true },
    }),
    prisma.$queryRaw<DailyMoney[]>`
      SELECT p.correction_date AS date, p.payment_method AS method, -SUM(ROUND(p.amount::numeric, 2)) AS amount
      FROM fee_payments p JOIN academic_years y ON y.id = p.academic_year_id
      WHERE y.school_id = ${schoolId}
        AND (p.correction_date LIKE ${yearPrefix} OR p.correction_date IN (${Prisma.join(dates)}))
      GROUP BY p.correction_date, p.payment_method
    `,
  ]);
  const grouped = [...receipts, ...corrections];

  const totalsByDate = new Map<string, number>();
  const methodsByMonth = new Map<string, Record<string, number>>();
  const methodsByYear: Record<string, number> = Object.create(null);
  const methodsToday: Record<string, number> = Object.create(null);
  for (const row of grouped) {
    const date = normalizeReceiptDate(row.date);
    const amount = feeMinorUnits(row.amount);
    if (!/^\d{4}\/\d{2}\/\d{2}$/.test(date) || date > today) continue;
    totalsByDate.set(date, (totalsByDate.get(date) ?? 0) + amount);
    const method = row.method?.trim() || "Cash";
    if (date === today) methodsToday[method] = (methodsToday[method] ?? 0) + amount;
    if (date.slice(0, 4) === currentYear) {
      const month = date.slice(0, 7);
      const methods = methodsByMonth.get(month) ?? Object.create(null);
      methods[method] = (methods[method] ?? 0) + amount;
      methodsByMonth.set(month, methods);
      methodsByYear[method] = (methodsByYear[method] ?? 0) + amount;
    }
  }

  const daily = (date: string) => ({
    amount: feeRupees(totalsByDate.get(date) ?? 0),
    receipts: countReceipts(dailyPayments.filter((p) => normalizeReceiptDate(p.paymentDate) === date)),
  });

  const methodAmounts = (methods: Record<string, number>) => Object.fromEntries(
    Object.entries(methods).map(([method, paisa]) => [method, feeRupees(paisa)]),
  );

  res.json({ data: {
    today,
    current: daily(today),
    previous: daily(yesterday),
    trend: dates.map(date => ({ date, amount: feeRupees(totalsByDate.get(date) ?? 0) })),
    methodsToday: methodAmounts(methodsToday),
    methodsByYear: methodAmounts(methodsByYear),
    methodsByMonth: Object.fromEntries([...methodsByMonth].map(([month, methods]) => [month, methodAmounts(methods)])),
  } });
});

// ─── DAILY CASH BOOK ────────────────────────────────────

// GET /api/accountant-reports/daily-cashbook?date=2082/12/12&academicYearId=xxx
router.get("/daily-cashbook", authenticate, ADMIN_OR_ACCOUNTANT, async (req, res) => {
  const schoolId = getSchoolId(req);
  const { date, academicYearId, allYears } = req.query;
  if (!date || (!academicYearId && allYears !== "true")) {
    return res.status(400).json({ error: "date and academicYearId are required" });
  }

  const dateStr = normalizeReceiptDate(String(date));
  const yearId = String(academicYearId);
  if (academicYearId) await verifyAcademicYear(yearId, schoolId);

  const activity = await prisma.feePayment.findMany({
    where: {
      academicYear: { schoolId },
      ...(academicYearId ? { academicYearId: yearId } : {}),
      OR: [
        { ...issuedPayments, paymentDate: { in: receiptDateVariants(dateStr) } },
        { correctionDate: dateStr },
      ],
    },
    include: { student: { select: receiptStudentSelect }, feeCategory: { select: { name: true } } },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  const payments = activity.filter(p => normalizeReceiptDate(p.paymentDate) === dateStr && (!p.deletedAt || p.correctionDate));
  const corrections = activity.filter(p => p.correctionDate === dateStr).map(p => ({
    id: p.id, receiptNumber: p.receiptNumber || "—", studentName: receiptStudentDetails(p).name,
    category: p.receiptCategoryName ?? p.feeCategory.name, paidMonth: p.paidMonth,
    paymentMethod: p.paymentMethod, amount: p.amount,
  }));

  // Group by receipt number
  const receiptMap = new Map<string, {
    receiptNumber: string;
    studentName: string;
    className: string;
    section: string;
    rollNo: number | null;
    paymentMethod: string | null;
    items: { category: string; amount: number; paidMonth: string | null }[];
    total: number;
  }>();

  for (const p of payments) {
    const key = p.receiptNumber || p.id;
    if (!receiptMap.has(key)) {
      const student = receiptStudentDetails(p);
      receiptMap.set(key, {
        receiptNumber: p.receiptNumber || "—",
        studentName: student.name,
        className: student.className,
        section: student.section,
        rollNo: student.rollNo,
        paymentMethod: p.paymentMethod,
        items: [],
        total: 0,
      });
    }
    const entry = receiptMap.get(key)!;
    entry.items.push({
      category: p.receiptCategoryName ?? p.feeCategory.name,
      amount: p.amount,
      paidMonth: p.paidMonth,
    });
    entry.total += feeMinorUnits(p.amount);
  }

  const receipts = Array.from(receiptMap.values(), receipt => ({ ...receipt, total: feeRupees(receipt.total) }));

  const categorySummary = new Map<string, number>();
  const methodSummary = new Map<string, number>();
  const movements = [
    ...payments.map(p => ({ category: p.receiptCategoryName ?? p.feeCategory.name, paymentMethod: p.paymentMethod, amount: p.amount })),
    ...corrections.map(p => ({ ...p, amount: -p.amount })),
  ];
  for (const { category, paymentMethod, amount } of movements) {
    const method = paymentMethod || "Cash";
    const paisa = feeMinorUnits(amount);
    categorySummary.set(category, (categorySummary.get(category) ?? 0) + paisa);
    methodSummary.set(method, (methodSummary.get(method) ?? 0) + paisa);
  }

  const grossTotal = payments.reduce((sum, p) => sum + feeMinorUnits(p.amount), 0);
  const correctionTotal = corrections.reduce((sum, p) => sum + feeMinorUnits(p.amount), 0);

  res.json({
    data: {
      date: dateStr,
      receipts,
      corrections,
      categorySummary: [...categorySummary].map(([name, paisa]) => ({ name, amount: feeRupees(paisa) })),
      methodSummary: [...methodSummary].map(([method, paisa]) => ({ method, amount: feeRupees(paisa) })),
      grossTotal: feeRupees(grossTotal),
      correctionTotal: feeRupees(correctionTotal),
      grandTotal: feeRupees(grossTotal - correctionTotal),
      totalReceipts: receipts.length,
    },
  });
});

// ─── PAYMENT HISTORY SEARCH ─────────────────────────────

// GET /api/accountant-reports/payment-history?academicYearId=xxx&search=xxx&dateFrom=xxx&dateTo=xxx&gradeId=xxx&sectionId=xxx
router.get("/payment-history", authenticate, ADMIN_OR_ACCOUNTANT, async (req, res) => {
  const schoolId = getSchoolId(req);
  const { academicYearId, search, dateFrom, dateTo, gradeId, sectionId, page = "1", limit = "50", dashboard, paymentDate } = req.query;
  if (!academicYearId && dashboard !== "true") {
    return res.status(400).json({ error: "academicYearId is required" });
  }
  if (academicYearId) await verifyAcademicYear(String(academicYearId), schoolId);

  const where: any = {
    ...(academicYearId ? { academicYearId: String(academicYearId) } : { academicYear: { schoolId } }),
    ...(dashboard === "true" ? {} : { deletedAt: null }),
  };

  // Date range filter
  if (dateFrom || dateTo) {
    // Filter payments by paymentDate string comparison (BS dates are sortable as strings)
    if (dateFrom && dateTo) {
      where.paymentDate = { gte: String(dateFrom), lte: String(dateTo) };
    } else if (dateFrom) {
      where.paymentDate = { gte: String(dateFrom) };
    } else if (dateTo) {
      where.paymentDate = { lte: String(dateTo) };
    }
  }

  if (dashboard === "true" && typeof paymentDate === "string" && paymentDate) {
    where.paymentDate = { in: receiptDateVariants(paymentDate) };
  }

  // Grade/section filter
  if (sectionId) {
    where.student = { sectionId: String(sectionId) };
  } else if (gradeId) {
    where.student = { section: { gradeId: String(gradeId) } };
  }

  // Search filter (receipt number or student name)
  if (search) {
    const searchStr = String(search);
    where.OR = [
      { receiptNumber: { contains: searchStr, mode: "insensitive" } },
      { externalReceipt: { contains: searchStr, mode: "insensitive" } },
      { notice: { reference: { contains: searchStr, mode: "insensitive" }, schoolId } },
      { student: { name: { contains: searchStr, mode: "insensitive" } } },
    ];
  }

  const pageNum = Math.max(1, parseInt(String(page), 10) || 1);
  const pageSize = Math.min(100, Math.max(1, parseInt(String(limit), 10) || 50));

  // Find matching receipts first, then retrieve all their lines even when a
  // receipt crosses a page boundary or only one of its lines matches.
  const receiptHeaders = dashboard === "true" ? await prisma.feePayment.groupBy({
    by: ["receiptNumber"],
    where: { AND: [where, { receiptNumber: { not: null } }] },
    _max: { createdAt: true },
    orderBy: [{ _max: { createdAt: "desc" } }, { receiptNumber: "desc" }],
    skip: (pageNum - 1) * pageSize,
    take: pageSize + 1,
  }) : null;

  const [payments, total] = await Promise.all([
    prisma.feePayment.findMany({
      where: receiptHeaders ? {
        academicYear: { schoolId },
        ...(academicYearId ? { academicYearId: String(academicYearId) } : {}),
        receiptNumber: { in: receiptHeaders.slice(0, pageSize).flatMap(({ receiptNumber }) => receiptNumber ?? []) },
      } : where,
      include: {
        notice: { select: { reference: true } },
        student: {
          select: receiptStudentSelect,
        },
        feeCategory: { select: { id: true, name: true } },
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      ...(receiptHeaders ? {} : { skip: (pageNum - 1) * pageSize, take: pageSize }),
    }),
    receiptHeaders ? Promise.resolve(Math.min(receiptHeaders.length, pageSize)) : prisma.feePayment.count({ where }),
  ]);

  res.json({
    data: {
      payments: payments.map((p) => {
        const student = receiptStudentDetails(p);
        return {
          id: p.id,
          receiptNumber: p.receiptNumber || "—",
          externalReceipt: p.externalReceipt, noticeReference: p.notice?.reference, noticeVersion: p.noticeVersion,
          studentName: student.name,
          className: student.className,
          section: student.section,
          rollNo: student.rollNo,
          category: p.receiptCategoryName ?? p.feeCategory.name,
          corrected: p.deletedAt !== null,
          amount: p.amount,
          paidMonth: p.paidMonth,
          paymentDate: p.paymentDate,
          createdAt: p.createdAt,
          paymentMethod: p.paymentMethod || "Cash",
        };
      }),
      total,
      page: pageNum,
      pages: Math.ceil(total / pageSize),
      ...(receiptHeaders ? { hasMore: receiptHeaders.length > pageSize } : {}),
    },
  });
});

// ─── FEE DEFAULTER REPORT ───────────────────────────────

// GET /api/accountant-reports/defaulters?academicYearId=xxx&gradeId=xxx&sectionId=xxx&currentMonth=Magh
router.get("/defaulters", authenticate, ADMIN_OR_ACCOUNTANT, async (req, res) => {
  const schoolId = getSchoolId(req);
  const { academicYearId, gradeId, sectionId, currentMonth = "Magh" } = req.query;
  if (!academicYearId) {
    return res.status(400).json({ error: "academicYearId is required" });
  }

  const summaryOnly = req.query.summaryOnly === "true";
  const yearId = String(academicYearId);
  await verifyAcademicYear(yearId, schoolId);
  const monthName = String(currentMonth);
  const monthIndex = nepaliMonths.indexOf(monthName);
  if (monthIndex < 0) {
    return res.status(400).json({ error: "Invalid month name" });
  }

  // Always scope to this school via the verified academicYearId (section -> grade -> academicYear).
  // Without this, a request with no gradeId/sectionId would return students from every school.
  const studentWhere: any = {
    isActive: true,
    status: "ACTIVE",
    section: { grade: { academicYearId: yearId } },
  };
  if (sectionId) {
    studentWhere.sectionId = String(sectionId);
  } else if (gradeId) {
    studentWhere.section = { gradeId: String(gradeId), grade: { academicYearId: yearId } };
  }

  const students = await prisma.student.findMany({
    where: studentWhere,
    select: {
      id: true,
      feeStarts: feeStartSelection(yearId),
      name: !summaryOnly,
      rollNo: !summaryOnly,
      guardianPhone: !summaryOnly,
      section: { select: { gradeId: true, name: !summaryOnly, grade: !summaryOnly && { select: { name: true } } } },
    },
    orderBy: summaryOnly ? undefined
      : [{ section: { grade: { displayOrder: "asc" } } }, { section: { name: "asc" } }, { rollNo: "asc" }],
  });

  if (students.length === 0) {
    return res.json({ data: { ...(summaryOnly ? {} : { defaulters: [] }), summary: { totalStudents: 0, totalDefaulters: 0, totalDue: 0, monthlyArrears: 0 } } });
  }

  const gradeIds = [...new Set(students.map(student => student.section.gradeId))];
  const studentIds = students.map(student => student.id);
  const studentScope = { academicYearId: yearId, studentId: { in: studentIds } };
  const [structures, routines, payments, overrides, assignments] = await Promise.all([
    prisma.feeStructure.findMany({ where: { academicYearId: yearId, gradeId: { in: gradeIds } } }),
    prisma.examRoutine.findMany({
      where: { gradeId: { in: gradeIds } },
      select: { gradeId: true, examTypeId: true, examDate: true },
    }),
    prisma.feePayment.findMany({
      where: { ...studentScope, deletedAt: null },
      select: { studentId: true, feeCategoryId: true, paidMonth: true, amount: true },
    }),
    prisma.studentFeeOverride.findMany({ where: studentScope }),
    prisma.studentFeeAssignment.findMany({ where: studentScope }),
  ]);

  const structuresByGrade = groupByKey(structures, entry => entry.gradeId);
  const examMonthsByGrade = new Map([...groupByKey(routines, entry => entry.gradeId)]
    .map(([gradeId, entries]) => [gradeId, buildExamMonthMap(entries)]));
  const paymentsByStudent = groupByKey(payments, entry => entry.studentId);
  const overridesByStudent = groupByKey(overrides, entry => entry.studentId);
  const assignmentsByStudent = groupByKey(assignments, entry => entry.studentId);

  const defaulters = [];
  let totalDefaulters = 0;
  let totalDue = 0;
  let monthlyArrears = 0;
  for (const student of students) {
    const gradeId = student.section.gradeId;
    const studentOverrides = overridesByStudent.get(student.id) ?? [];
    const obligations = feeObligations(
      structuresByGrade.get(gradeId) ?? [],
      assignmentsByStudent.get(student.id) ?? [],
      studentOverrides,
      examMonthsByGrade.get(gradeId) ?? {}, startMonthFor(student),
    );
    const due = summarizeObligations(obligations, paymentsByStudent.get(student.id) ?? [], monthIndex);
    monthlyArrears += feeMinorUnits(due.monthlyArrears);

    if (due.balance <= 0) continue;
    totalDefaulters++;
    totalDue += feeMinorUnits(due.balance);

    if (!summaryOnly) {
      defaulters.push({
        studentId: student.id,
        studentName: student.name,
        className: student.section.grade.name,
        section: student.section.name,
        rollNo: student.rollNo,
        guardianPhone: student.guardianPhone || "—",
        expectedUpTo: due.expected,
        totalPaid: due.paid,
        balance: due.balance,
        monthsPending: due.pending.size,
      });
    }
  }

  res.json({
    data: {
      ...(summaryOnly ? {} : { defaulters }),
      currentMonth: monthName,
      summary: {
        totalStudents: students.length,
        totalDefaulters,
        totalDue: feeRupees(totalDue),
        monthlyArrears: feeRupees(monthlyArrears),
      },
    },
  });
});

// ─── FEE DISCOUNT REPORT ────────────────────────────────

// GET /api/accountant-reports/discounts?academicYearId=xxx
router.get("/discounts", authenticate, ADMIN_OR_ACCOUNTANT, async (req, res) => {
  const schoolId = getSchoolId(req);
  const { academicYearId } = req.query;
  if (!academicYearId) {
    return res.status(400).json({ error: "academicYearId is required" });
  }
  await verifyAcademicYear(String(academicYearId), schoolId);

  const savedOverrides = await prisma.studentFeeOverride.findMany({
    where: { academicYearId: String(academicYearId) },
    include: {
      student: {
        select: {
          id: true, name: true, rollNo: true,
          section: { select: { name: true, grade: { select: { name: true } } } },
        },
      },
      feeCategory: { select: { id: true, name: true } },
    },
    orderBy: { createdAt: "desc" },
  });

  const overrides = rowsAtMonth(savedOverrides, Number(todayInNepalBS().split("/")[1]));

  // Summary by type
  const typeSummary = { PERCENTAGE: 0, FLAT: 0 };
  const categorySummary: Record<string, { count: number; totalDiscount: number }> = {};

  for (const o of overrides) {
    if (o.discountType === "PERCENTAGE") typeSummary.PERCENTAGE++;
    else typeSummary.FLAT++;

    const cat = o.feeCategory.name;
    if (!categorySummary[cat]) categorySummary[cat] = { count: 0, totalDiscount: 0 };
    categorySummary[cat].count++;
    if (o.discountType === "FLAT") {
      categorySummary[cat].totalDiscount += feeMinorUnits(o.overrideAmount);
    }
  }

  res.json({
    data: {
      discounts: overrides.map((o) => ({
        id: o.id,
        studentName: o.student.name,
        className: o.student.section?.grade?.name || "",
        section: o.student.section?.name || "",
        rollNo: o.student.rollNo,
        category: o.feeCategory.name,
        discountType: o.discountType,
        discountPercent: o.discountPercent,
        overrideAmount: o.overrideAmount,
        reason: o.reason || "—",
      })),
      summary: {
        totalDiscounts: overrides.length,
        byType: typeSummary,
        byCategory: Object.entries(categorySummary).map(([name, data]) => ({
          name, count: data.count, totalDiscount: feeRupees(data.totalDiscount),
        })),
      },
    },
  });
});

// ─── MONTHLY FINANCIAL SUMMARY ──────────────────────────

// GET /api/accountant-reports/monthly-summary?academicYearId=xxx&month=Magh
router.get("/monthly-summary", authenticate, ADMIN_OR_ACCOUNTANT, async (req, res) => {
  const schoolId = getSchoolId(req);
  const { academicYearId, month } = req.query;
  if (!academicYearId) {
    return res.status(400).json({ error: "academicYearId is required" });
  }

  const yearId = String(academicYearId);
  await verifyAcademicYear(yearId, schoolId);

  // Get all payments, optionally filtered by month
  const paymentWhere: any = { academicYearId: yearId, deletedAt: null };
  if (month) {
    paymentWhere.paidMonth = String(month);
  }

  const payments = await prisma.feePayment.findMany({
    where: paymentWhere,
    include: {
      feeCategory: { select: { name: true } },
    },
  });

  // Group by month
  const monthlyData: Record<string, { collected: number; receipts: Set<string> }> = {};
  for (const m of nepaliMonths) {
    monthlyData[m] = { collected: 0, receipts: new Set() };
  }

  const fixedFees = { expected: 0, collected: 0, receipts: new Set<string>() };

  // Group by category
  const categoryData: Record<string, number> = {};

  for (const p of payments) {
    const m = p.paidMonth || "Other";
    const paisa = feeMinorUnits(p.amount);
    const bucket = p.paidMonth ? monthlyData[m] : fixedFees;
    if (bucket) {
      bucket.collected += paisa;
      bucket.receipts.add(p.receiptNumber ?? p.id);
    }

    const cat = p.feeCategory.name;
    categoryData[cat] = (categoryData[cat] || 0) + paisa;
  }

  // Project scheduled fees by their allocation month, including student assignments
  // and exam fees scheduled for that month.
  const grades = await prisma.grade.findMany({
    where: { academicYearId: yearId },
    include: {
      sections: {
        include: {
          students: {
            where: { isActive: true, status: "ACTIVE" },
            select: { id: true, feeStarts: feeStartSelection(yearId) },
          },
        },
      },
      feeStructures: { where: { academicYearId: yearId } },
    },
  });

  const allStudentIds = grades.flatMap(grade => grade.sections.flatMap(section => section.students.map(student => student.id)));
  const studentScope = { studentId: { in: allStudentIds }, academicYearId: yearId };
  const [overrides, assignments, routines] = await Promise.all([
    prisma.studentFeeOverride.findMany({ where: studentScope }),
    prisma.studentFeeAssignment.findMany({ where: studentScope }),
    prisma.examRoutine.findMany({
      where: { gradeId: { in: grades.map(grade => grade.id) } },
      select: { gradeId: true, examTypeId: true, examDate: true },
    }),
  ]);
  const overridesByStudent = groupByKey(overrides, entry => entry.studentId);
  const assignmentsByStudent = groupByKey(assignments, entry => entry.studentId);
  const routinesByGrade = groupByKey(routines, entry => entry.gradeId);
  const expectedByMonth = new Map<string, number>();

  for (const grade of grades) {
    const examMonths = buildExamMonthMap(routinesByGrade.get(grade.id) ?? []);
    for (const section of grade.sections) {
      for (const student of section.students) {
        const studentOverrides = overridesByStudent.get(student.id) ?? [];
        const obligations = feeObligations(
          grade.feeStructures, assignmentsByStudent.get(student.id) ?? [], studentOverrides, examMonths, startMonthFor(student),
        );
        for (const { paidMonth, amount } of obligations) {
          const paisa = feeMinorUnits(amount);
          if (paidMonth) expectedByMonth.set(paidMonth, (expectedByMonth.get(paidMonth) ?? 0) + paisa);
          else fixedFees.expected += paisa;
        }
      }
    }
  }

  const totalCollected = sumFeeAmounts(payments, payment => payment.amount);

  res.json({
    data: {
      months: nepaliMonths.map((m) => ({
        month: m,
        collected: feeRupees(monthlyData[m]?.collected ?? 0),
        receiptCount: monthlyData[m]?.receipts.size || 0,
        expected: feeRupees(expectedByMonth.get(m) ?? 0),
      })),
      byCategory: Object.entries(categoryData).map(([name, paisa]) => ({ name, amount: feeRupees(paisa) })),
      fixedFees: { expected: feeRupees(fixedFees.expected), collected: feeRupees(fixedFees.collected), receiptCount: fixedFees.receipts.size },
      totalCollected,
      totalExpected: feeRupees([...expectedByMonth.values()].reduce((sum, paisa) => sum + paisa, fixedFees.expected)),
      studentCount: allStudentIds.length,
    },
  });
});

// ─── STUDENT COUNT REPORT ───────────────────────────────

// GET /api/accountant-reports/student-count?academicYearId=xxx
router.get("/student-count", authenticate, ADMIN_OR_ACCOUNTANT, async (req, res) => {
  const schoolId = getSchoolId(req);
  const { academicYearId } = req.query;
  if (!academicYearId) {
    return res.status(400).json({ error: "academicYearId is required" });
  }
  await verifyAcademicYear(String(academicYearId), schoolId);

  const grades = await prisma.grade.findMany({
    where: { academicYearId: String(academicYearId) },
    orderBy: { displayOrder: "asc" },
    include: {
      sections: {
        orderBy: { name: "asc" },
        include: {
          students: {
            where: { isActive: true },
            select: { id: true, gender: true, status: true },
          },
        },
      },
    },
  });

  const gradeData = grades.map((g) => {
    const sections = g.sections.map((s) => {
      const total = s.students.length;
      const male = s.students.filter((st) => st.gender?.toLowerCase() === "male").length;
      const female = s.students.filter((st) => st.gender?.toLowerCase() === "female").length;
      const other = total - male - female;
      return { sectionName: s.name, total, male, female, other };
    });

    const gradeTotal = sections.reduce((s, sec) => s + sec.total, 0);
    const gradeMale = sections.reduce((s, sec) => s + sec.male, 0);
    const gradeFemale = sections.reduce((s, sec) => s + sec.female, 0);
    const gradeOther = sections.reduce((s, sec) => s + sec.other, 0);

    return {
      gradeName: g.name,
      sections,
      total: gradeTotal,
      male: gradeMale,
      female: gradeFemale,
      other: gradeOther,
    };
  });

  const grandTotal = gradeData.reduce((s, g) => s + g.total, 0);
  const grandMale = gradeData.reduce((s, g) => s + g.male, 0);
  const grandFemale = gradeData.reduce((s, g) => s + g.female, 0);

  res.json({
    data: {
      grades: gradeData,
      grand: { total: grandTotal, male: grandMale, female: grandFemale, other: grandTotal - grandMale - grandFemale },
    },
  });
});

export default router;