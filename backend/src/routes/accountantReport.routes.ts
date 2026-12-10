import { Router } from "express";
import prisma from "../utils/prisma";
import { authenticate, authorize, getSchoolId } from "../middleware/auth";
import { buildExamMonthMap, feeObligations, groupByKey, nepaliMonths, summarizeObligations } from "../services/feeObligations.service";
import { addDaysBS } from "../services/bsRange.service";
import { countReceipts, normalizeReceiptDate, receiptDateVariants, todayInNepalBS } from "../services/feeReceiptDate.service";
import { verifyAcademicYear } from "../utils/schoolScope";

const router = Router();

const ADMIN_OR_ACCOUNTANT = authorize("ADMIN", "ACCOUNTANT");


// Cash metrics follow the payment date and include receipts against older fee obligations.
router.get("/dashboard-collections", authenticate, ADMIN_OR_ACCOUNTANT, async (req, res) => {
  const schoolId = getSchoolId(req);
  const today = todayInNepalBS();
  const dates = Array.from({ length: 7 }, (_, index) => addDaysBS(today, index - 6));
  const yesterday = dates[5];
  const currentYear = today.slice(0, 4);
  const where = { academicYear: { schoolId }, deletedAt: null };
  const [grouped, dailyPayments] = await Promise.all([
    prisma.feePayment.groupBy({
      by: ["paymentDate", "paymentMethod"],
      where: {
        ...where,
        OR: [
          { paymentDate: { startsWith: currentYear } },
          { paymentDate: { in: dates.flatMap(receiptDateVariants) } },
        ],
      },
      _sum: { amount: true },
    }),
    prisma.feePayment.findMany({
      where: { ...where, paymentDate: { in: [today, yesterday].flatMap(receiptDateVariants) } },
      select: { id: true, receiptNumber: true, paymentDate: true },
    }),
  ]);

  const totalsByDate = new Map<string, number>();
  const methodsByMonth = new Map<string, Record<string, number>>();
  const methodsByYear: Record<string, number> = Object.create(null);
  const methodsToday: Record<string, number> = Object.create(null);
  for (const row of grouped) {
    const date = normalizeReceiptDate(row.paymentDate);
    if (!/^\d{4}\/\d{2}\/\d{2}$/.test(date) || date > today) continue;
    const amount = row._sum.amount ?? 0;
    totalsByDate.set(date, (totalsByDate.get(date) ?? 0) + amount);
    const method = row.paymentMethod?.trim() || "Cash";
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
    amount: totalsByDate.get(date) ?? 0,
    receipts: countReceipts(dailyPayments.filter((p) => normalizeReceiptDate(p.paymentDate) === date)),
  });

  res.json({ data: {
    today,
    current: daily(today),
    previous: daily(yesterday),
    trend: dates.map((date) => ({ date, amount: totalsByDate.get(date) ?? 0 })),
    methodsToday,
    methodsByYear,
    methodsByMonth: Object.fromEntries(methodsByMonth),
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

  const dateStr = String(date);
  const yearId = String(academicYearId);
  if (academicYearId) await verifyAcademicYear(yearId, schoolId);

  // Get all payments for this date
  const payments = await prisma.feePayment.findMany({
    where: {
      paymentDate: { in: receiptDateVariants(dateStr) },
      ...(academicYearId ? { academicYearId: yearId } : { academicYear: { schoolId } }),
      deletedAt: null,
    },
    include: {
      student: {
        select: {
          id: true, name: true, rollNo: true,
          section: { select: { name: true, grade: { select: { name: true } } } },
        },
      },
      feeCategory: { select: { id: true, name: true } },
    },
    orderBy: { createdAt: "asc" },
  });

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
      receiptMap.set(key, {
        receiptNumber: p.receiptNumber || "—",
        studentName: p.student.name,
        className: p.student.section?.grade?.name || "",
        section: p.student.section?.name || "",
        rollNo: p.student.rollNo,
        paymentMethod: p.paymentMethod,
        items: [],
        total: 0,
      });
    }
    const entry = receiptMap.get(key)!;
    entry.items.push({
      category: p.feeCategory.name,
      amount: p.amount,
      paidMonth: p.paidMonth,
    });
    entry.total += p.amount;
  }

  const receipts = Array.from(receiptMap.values());

  // Summary by category
  const categorySummary: Record<string, number> = {};
  for (const p of payments) {
    const cat = p.feeCategory.name;
    categorySummary[cat] = (categorySummary[cat] || 0) + p.amount;
  }

  // Summary by method
  const methodSummary: Record<string, number> = {};
  for (const p of payments) {
    const method = p.paymentMethod || "Cash";
    methodSummary[method] = (methodSummary[method] || 0) + p.amount;
  }

  const grandTotal = payments.reduce((s, p) => s + p.amount, 0);

  res.json({
    data: {
      date: dateStr,
      receipts,
      categorySummary: Object.entries(categorySummary).map(([name, amount]) => ({ name, amount })),
      methodSummary: Object.entries(methodSummary).map(([method, amount]) => ({ method, amount })),
      grandTotal,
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
    deletedAt: null,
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
        deletedAt: null,
        receiptNumber: { in: receiptHeaders.slice(0, pageSize).flatMap(({ receiptNumber }) => receiptNumber ?? []) },
      } : where,
      include: {
        student: {
          select: {
            id: true, name: true, rollNo: true,
            section: { select: { name: true, grade: { select: { name: true } } } },
          },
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
      payments: payments.map((p) => ({
        id: p.id,
        receiptNumber: p.receiptNumber || "—",
        studentName: p.student.name,
        className: p.student.section?.grade?.name || "",
        section: p.student.section?.name || "",
        rollNo: p.student.rollNo,
        category: p.feeCategory.name,
        amount: p.amount,
        paidMonth: p.paidMonth,
        paymentDate: p.paymentDate,
        createdAt: p.createdAt,
        paymentMethod: p.paymentMethod || "Cash",
      })),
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
    include: {
      section: { select: { id: true, name: true, gradeId: true, grade: { select: { id: true, name: true } } } },
    },
    orderBy: [{ section: { grade: { displayOrder: "asc" } } }, { section: { name: "asc" } }, { rollNo: "asc" }],
  });

  if (students.length === 0) {
    return res.json({ data: { defaulters: [], summary: { totalStudents: 0, totalDefaulters: 0, totalDue: 0, monthlyArrears: 0 } } });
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
    prisma.feePayment.findMany({ where: { ...studentScope, deletedAt: null } }),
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
  let monthlyArrears = 0;
  for (const student of students) {
    const gradeId = student.section.gradeId;
    const studentOverrides = new Map((overridesByStudent.get(student.id) ?? []).map(entry => [entry.feeCategoryId, entry]));
    const obligations = feeObligations(
      structuresByGrade.get(gradeId) ?? [],
      assignmentsByStudent.get(student.id) ?? [],
      studentOverrides,
      examMonthsByGrade.get(gradeId) ?? {},
    );
    const due = summarizeObligations(obligations, paymentsByStudent.get(student.id) ?? [], monthIndex);
    monthlyArrears += due.monthlyArrears;

    if (due.balance > 0) {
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
      defaulters,
      currentMonth: monthName,
      summary: {
        totalStudents: students.length,
        totalDefaulters: defaulters.length,
        totalDue: defaulters.reduce((s, d) => s + d.balance, 0),
        monthlyArrears,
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

  const overrides = await prisma.studentFeeOverride.findMany({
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
      categorySummary[cat].totalDiscount += o.overrideAmount;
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
        byCategory: Object.entries(categorySummary).map(([name, data]) => ({ name, ...data })),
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

  // Group by category
  const categoryData: Record<string, number> = {};

  for (const p of payments) {
    const m = p.paidMonth || "Other";
    if (monthlyData[m]) {
      monthlyData[m].collected += p.amount;
      if (p.receiptNumber) monthlyData[m].receipts.add(p.receiptNumber);
    }

    const cat = p.feeCategory.name;
    categoryData[cat] = (categoryData[cat] || 0) + p.amount;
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
            select: { id: true },
          },
        },
      },
      feeStructures: { where: { academicYearId: yearId, frequency: { in: ["MONTHLY", "PER_EXAM"] } } },
    },
  });

  const allStudentIds = grades.flatMap(grade => grade.sections.flatMap(section => section.students.map(student => student.id)));
  const studentScope = { studentId: { in: allStudentIds }, academicYearId: yearId };
  const [overrides, assignments, routines] = await Promise.all([
    prisma.studentFeeOverride.findMany({ where: studentScope }),
    prisma.studentFeeAssignment.findMany({ where: { ...studentScope, frequency: "MONTHLY" } }),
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
        const studentOverrides = new Map((overridesByStudent.get(student.id) ?? []).map(entry => [entry.feeCategoryId, entry]));
        const obligations = feeObligations(
          grade.feeStructures, assignmentsByStudent.get(student.id) ?? [], studentOverrides, examMonths,
        );
        for (const { paidMonth, amount } of obligations) {
          if (paidMonth) expectedByMonth.set(paidMonth, (expectedByMonth.get(paidMonth) ?? 0) + amount);
        }
      }
    }
  }

  const totalCollected = payments.reduce((s, p) => s + p.amount, 0);

  res.json({
    data: {
      months: nepaliMonths.map((m) => ({
        month: m,
        collected: monthlyData[m]?.collected || 0,
        receiptCount: monthlyData[m]?.receipts.size || 0,
        expected: expectedByMonth.get(m) ?? 0,
      })),
      byCategory: Object.entries(categoryData).map(([name, amount]) => ({ name, amount })),
      totalCollected,
      totalExpected: [...expectedByMonth.values()].reduce((sum, amount) => sum + amount, 0),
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