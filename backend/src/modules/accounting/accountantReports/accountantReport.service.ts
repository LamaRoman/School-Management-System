import { rowsAtMonth } from "../../fees/billing/feeTimeline.service";
import { Prisma } from "@prisma/client";
import { receiptStudentDetails } from "../../fees/payments/feeReceiptSnapshot.service";
import { startMonthFor,buildExamMonthMap,feeObligations,feeMinorUnits,feeRupees,groupByKey,nepaliMonths,summarizeObligations,sumFeeAmounts } from "../../fees/billing/feeObligations.service";
import { addDaysBS } from "../../calendar/bsRange.service";
import { countReceipts,normalizeReceiptDate,receiptDateVariants,todayInNepalBS } from "../../fees/payments/feeReceiptDate.service";
import { inSchoolTransaction } from "../../schools/schoolTransaction";
import { verifyAcademicYear } from "../../schools/schoolScope";
import { BusinessRuleError } from "../../../errors/BusinessRuleError";
import * as repository from "./accountantReport.repository";
import type * as validation from "./accountantReport.validation";

const issuedPayments: Prisma.FeePaymentWhereInput = { OR: [{ deletedAt: null }, { correctionDate: { not: null } }] };

export async function dashboardCollections(schoolId: string) {
  const today = todayInNepalBS();
  const dates = Array.from({ length: 7 }, (_, index) => addDaysBS(today, index - 6));
  const yesterday = dates[5];
  const currentYear = today.slice(0, 4);
  const school = { academicYear: { schoolId } };
  const dateVariants = dates.flatMap(receiptDateVariants);
  const yearPrefix = `${currentYear}%`;

  const [receipts, dailyPayments, corrections, refunds] = await Promise.all([
    repository.sumDailyReceipts(schoolId, yearPrefix, dateVariants),
    repository.listDailyReceiptHeaders({ ...school, ...issuedPayments, AND:[{OR:[{paymentMethod:null},{paymentMethod:{not:"STUDENT_CREDIT"}}]}], paymentDate: { in: [today, yesterday].flatMap(receiptDateVariants) } }),
    repository.sumDailyCorrections(schoolId, yearPrefix, dates),
    inSchoolTransaction(schoolId,tx=>repository.sumDailyStudentRefunds(tx,schoolId,yearPrefix,dates)),
  ]);
  const grouped = [...receipts, ...corrections, ...refunds];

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

  return {
    today,
    current: daily(today),
    previous: daily(yesterday),
    trend: dates.map(date => ({ date, amount: feeRupees(totalsByDate.get(date) ?? 0) })),
    methodsToday: methodAmounts(methodsToday),
    methodsByYear: methodAmounts(methodsByYear),
    methodsByMonth: Object.fromEntries([...methodsByMonth].map(([month, methods]) => [month, methodAmounts(methods)])),
  };
}

export async function dailyCashbook(schoolId: string, query: ReturnType<typeof validation.dailyCashbookQuery>) {
  const { date, academicYearId } = query;
  const dateStr = normalizeReceiptDate(date);
  if (academicYearId !== undefined) await verifyAcademicYear(academicYearId, schoolId);

  const activity = await repository.listCashBookPayments({
      academicYear: { schoolId },
      AND:[{OR:[{paymentMethod:null},{paymentMethod:{not:"STUDENT_CREDIT"}}]}],
      ...(academicYearId !== undefined ? { academicYearId } : {}),
      OR: [
        { ...issuedPayments, paymentDate: { in: receiptDateVariants(dateStr) } },
        { correctionDate: dateStr },
      ],
    });
  const refundRows=await inSchoolTransaction(schoolId,tx=>repository.listCashBookRefunds(tx,schoolId,dateStr,academicYearId));
  const refunds=refundRows.map(r=>({id:r.id,kind:r.kind,reference:r.journal.fiscalRef,studentName:r.student.name,reason:r.reason,paymentMethod:r.refundMethod,amount:r.amount.negated().toNumber()}));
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
    ...refunds.map(p=>({...p,category:"Student stock refund movements",amount:-p.amount})),
  ];
  for (const { category, paymentMethod, amount } of movements) {
    const method = paymentMethod || "Cash";
    const paisa = feeMinorUnits(amount);
    categorySummary.set(category, (categorySummary.get(category) ?? 0) + paisa);
    methodSummary.set(method, (methodSummary.get(method) ?? 0) + paisa);
  }

  const grossTotal = payments.reduce((sum, p) => sum + feeMinorUnits(p.amount), 0);
  const correctionTotal = corrections.reduce((sum, p) => sum + feeMinorUnits(p.amount), 0);

  return {
      date: dateStr,
      receipts,
      corrections,
      refunds,
      refundTotal:sumFeeAmounts(refunds,p=>p.amount),
      categorySummary: [...categorySummary].map(([name, paisa]) => ({ name, amount: feeRupees(paisa) })),
      methodSummary: [...methodSummary].map(([method, paisa]) => ({ method, amount: feeRupees(paisa) })),
      grossTotal: feeRupees(grossTotal),
      correctionTotal: feeRupees(correctionTotal),
      grandTotal: feeRupees(grossTotal - correctionTotal - refunds.reduce((sum,p)=>sum+feeMinorUnits(p.amount),0)),
      totalReceipts: receipts.length,
    };
}

export async function paymentHistory(schoolId: string, query: ReturnType<typeof validation.paymentHistoryQuery>) {
  const { academicYearId, search, dateFrom, dateTo, gradeId, sectionId, pageNum, pageSize, dashboard, paymentDate } = query;
  if (academicYearId !== undefined) await verifyAcademicYear(academicYearId, schoolId);

  const where: Prisma.FeePaymentWhereInput = {
    ...(academicYearId !== undefined ? { academicYearId } : { academicYear: { schoolId } }),
    ...(dashboard ? {} : { deletedAt: null }),
  };

  // Date range filter
  if (dateFrom !== undefined || dateTo !== undefined) {
    // Filter payments by paymentDate string comparison (BS dates are sortable as strings)
    if (dateFrom !== undefined && dateTo !== undefined) {
      where.paymentDate = { gte: dateFrom, lte: dateTo };
    } else if (dateFrom !== undefined) {
      where.paymentDate = { gte: dateFrom };
    } else if (dateTo !== undefined) {
      where.paymentDate = { lte: dateTo };
    }
  }

  if (dashboard && paymentDate) {
    where.paymentDate = { in: receiptDateVariants(paymentDate) };
  }

  // Grade/section filter
  if (sectionId !== undefined) {
    where.student = { sectionId };
  } else if (gradeId !== undefined) {
    where.student = { section: { gradeId } };
  }

  // Search filter (receipt number or student name)
  if (search !== undefined) {
    where.OR = [
      { receiptNumber: { contains: search, mode: "insensitive" } },
      { externalReceipt: { contains: search, mode: "insensitive" } },
      { notice: { reference: { contains: search, mode: "insensitive" }, schoolId } },
      { student: { name: { contains: search, mode: "insensitive" } } },
    ];
  }

  // Find matching receipts first, then retrieve all their lines even when a
  // receipt crosses a page boundary or only one of its lines matches.
  const { receiptHeaders, payments, total } = await inSchoolTransaction(schoolId, async tx => {
    const receiptHeaders = dashboard ? await repository.groupReceiptHeaders(tx, where, pageNum, pageSize) : null;
    const [payments, total] = await Promise.all([
      repository.listPaymentHistory(tx, receiptHeaders ? {
        academicYear: { schoolId },
        ...(academicYearId !== undefined ? { academicYearId } : {}),
        receiptNumber: { in: receiptHeaders.slice(0, pageSize).flatMap(({ receiptNumber }) => receiptNumber ?? []) },
      } : where, Boolean(receiptHeaders), pageNum, pageSize),
      receiptHeaders ? Math.min(receiptHeaders.length, pageSize) : repository.countPaymentHistory(tx, where),
    ]);
    return { receiptHeaders, payments, total };
  });

  return {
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
    };
}

export async function defaulters(schoolId: string, query: ReturnType<typeof validation.defaultersQuery>) {
  const { academicYearId: yearId, gradeId, sectionId, monthName, summaryOnly } = query;
  await verifyAcademicYear(yearId, schoolId);
  const monthIndex = nepaliMonths.indexOf(monthName);
  if (monthIndex < 0) {
    throw new BusinessRuleError("Invalid month name");
  }

  // Always scope to this school via the verified academicYearId (section -> grade -> academicYear).
  // Without this, a request with no gradeId/sectionId would return students from every school.
  const studentWhere: Prisma.StudentWhereInput = {
    isActive: true,
    status: "ACTIVE",
    section: { grade: { academicYearId: yearId } },
  };
  if (sectionId !== undefined) {
    studentWhere.sectionId = sectionId;
  } else if (gradeId !== undefined) {
    studentWhere.section = { gradeId, grade: { academicYearId: yearId } };
  }

  const students = await repository.listDefaulterStudents(studentWhere, yearId, summaryOnly);

  if (students.length === 0) {
    return { ...(summaryOnly ? {} : { defaulters: [] }), summary: { totalStudents: 0, totalDefaulters: 0, totalDue: 0, monthlyArrears: 0 } };
  }

  const gradeIds = [...new Set(students.map(student => student.section.gradeId))];
  const studentIds = students.map(student => student.id);
  const studentScope = { academicYearId: yearId, studentId: { in: studentIds } };
  const [structures, routines, payments, overrides, assignments] = await Promise.all([
    repository.listYearStructures(yearId, gradeIds),
    repository.listExamDates(gradeIds),
    repository.listObligationPayments(studentScope),
    repository.listStudentOverrides(studentScope),
    repository.listStudentAssignments(studentScope),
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

  return {
      ...(summaryOnly ? {} : { defaulters }),
      currentMonth: monthName,
      summary: {
        totalStudents: students.length,
        totalDefaulters,
        totalDue: feeRupees(totalDue),
        monthlyArrears: feeRupees(monthlyArrears),
      },
    };
}

export async function discounts(schoolId: string, query: ReturnType<typeof validation.academicYearQuery>) {
  const { academicYearId } = query;
  await verifyAcademicYear(academicYearId, schoolId);

  const savedOverrides = await repository.listDiscounts(academicYearId);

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

  return {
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
    };
}

export async function monthlySummary(schoolId: string, query: ReturnType<typeof validation.monthlySummaryQuery>) {
  const { academicYearId: yearId, month } = query;

  await verifyAcademicYear(yearId, schoolId);

  // Get all payments, optionally filtered by month
  const paymentWhere: Prisma.FeePaymentWhereInput = { academicYearId: yearId, deletedAt: null };
  if (month !== undefined) {
    paymentWhere.paidMonth = month;
  }

  const payments = await repository.listMonthlyPayments(paymentWhere);

  const caps=await repository.listStockFeeCaps(yearId,schoolId,[...new Set(payments.filter(p=>p.feeCategory.stockLabel).map(p=>p.feeCategoryId))]);
  const remainingStock = new Map(caps.map(c=>[c.studentId+":"+c.feeCategoryId,feeMinorUnits(c.amount)]));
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
    let paisa = feeMinorUnits(p.amount);
    if (p.feeCategory.stockLabel) {
      const key=p.studentId+":"+p.feeCategoryId,remaining=remainingStock.get(key)??0;
      paisa=Math.min(remaining,paisa);remainingStock.set(key,remaining-paisa);
      if(paisa<=0)continue;
    }
    const bucket = p.paidMonth ? monthlyData[m] : fixedFees;
    if (bucket) {
      bucket.collected += paisa;
      bucket.receipts.add(p.receiptNumber ?? p.id);
    }

    const cat = p.feeCategory.stockLabel ?? p.feeCategory.name;
    categoryData[cat] = (categoryData[cat] || 0) + paisa;
  }

  // Project scheduled fees by their allocation month, including student assignments
  // and exam fees scheduled for that month.
  const grades = await repository.listGradeFeesAndStudents(yearId);

  const allStudentIds = grades.flatMap(grade => grade.sections.flatMap(section => section.students.map(student => student.id)));
  const studentScope = { studentId: { in: allStudentIds }, academicYearId: yearId };
  const [overrides, assignments, routines] = await Promise.all([
    repository.listStudentOverrides(studentScope),
    repository.listStudentAssignments(studentScope),
    repository.listExamDates(grades.map(grade => grade.id)),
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

  const totalCollected = feeRupees(Object.values(monthlyData).reduce((sum,bucket)=>sum+bucket.collected,fixedFees.collected));

  return {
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
    };
}

export async function studentCount(schoolId: string, query: ReturnType<typeof validation.academicYearQuery>) {
  const { academicYearId } = query;
  await verifyAcademicYear(academicYearId, schoolId);

  const grades = await repository.listGradeStudentCounts(academicYearId);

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

  return {
      grades: gradeData,
      grand: { total: grandTotal, male: grandMale, female: grandFemale, other: grandTotal - grandMale - grandFemale },
    };
}
