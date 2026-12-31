import { creditDetails } from "../../inventory/studentCredit.service";
import { feeDocumentBrand } from "../email/feeDocumentEmail.template";
import { withPrivateLogo } from "../../upload/upload.service";
import { buildInvoice } from "../notices/feeNotice.service";
import { rowsAtMonth } from "./feeTimeline.service";
import { startMonthFor,buildExamMonthMap,nepaliMonths,feeObligations,summarizeObligations,createFeePaymentAllocator,sumFeeAmounts } from "./feeObligations.service";
import { feeReceiptTiming } from "../payments/feeReceiptDate.service";
import { Prisma } from "@prisma/client";
import { BusinessRuleError } from "../../../errors/BusinessRuleError";
import { NotFoundError } from "../../../errors/NotFoundError";
import { verifyAcademicYear,verifySection,verifyStudent } from "../../schools/schoolScope";
import { inSchoolTransaction } from "../../schools/schoolTransaction";
import { receiptStudentDetails } from "../payments/feeReceiptSnapshot.service";
import { sanitizeSchool } from "../../schools/sanitizeSchool";
import * as validation from "../fee.validation";
import * as repository from "./feeLedger.repository";

export async function sectionOverview(schoolId: string, query: ReturnType<typeof validation.sectionOverviewQuery>) {
  const { sectionId, academicYearId, currentMonth } = query;
  await Promise.all([
    verifySection(sectionId, schoolId),
    verifyAcademicYear(academicYearId, schoolId),
  ]);

  const monthIndex = currentMonth !== undefined ? nepaliMonths.indexOf(currentMonth) : 9;
  if (monthIndex === -1) throw new BusinessRuleError("Invalid currentMonth");

  const [section, students] = await Promise.all([
    repository.findSection(sectionId),
    repository.listOverviewStudents(sectionId, academicYearId),
  ]);

  const studentIds = students.map(s => s.id);

  const [structures, examRoutines, overrides, payments, allAssignments] = await Promise.all([
    repository.listOverviewRates(section.gradeId, academicYearId),
    repository.listOverviewExams(section.gradeId),
    repository.listOverviewOverrides(studentIds, academicYearId),
    repository.listOverviewPayments(studentIds, academicYearId),
    repository.listOverviewAssignments(studentIds, academicYearId),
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
    const stockAmounts = new Map(studentAssignments.filter(a=>a.frequency==="STOCK").map(a=>[a.feeCategoryId,a.amount]));
    const totalPaid = sumFeeAmounts(studentPayments, payment => {
      if(!stockAmounts.has(payment.feeCategoryId))return payment.amount;
      const remaining=stockAmounts.get(payment.feeCategoryId)??0;
      const applied=Math.min(remaining,payment.amount);stockAmounts.set(payment.feeCategoryId,remaining-applied);return applied;
    });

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

  return {
      grade: section.grade.name,
      section: section.name,
      currentMonth: nepaliMonths[monthIndex],
      students: overview,
    };
}

export async function studentLedger(schoolId: string, params: { studentId: string }, query: ReturnType<typeof validation.ledgerQuery>) {
  const { studentId } = params;
  const { academicYearId } = query;
  await Promise.all([
    verifyStudent(studentId, schoolId),
    verifyAcademicYear(academicYearId, schoolId),
  ]);

  const [student, overrides, payments, individualAssignments, studentCredit] = await Promise.all([
    repository.findLedgerStudent(studentId, academicYearId),
    repository.listLedgerOverrides(studentId, academicYearId),
    inSchoolTransaction(schoolId, tx => repository.listLedgerPayments(tx, studentId, academicYearId)),
    repository.listLedgerAssignments(studentId, academicYearId),
    inSchoolTransaction(schoolId,tx=>creditDetails(tx,schoolId,studentId)),
  ]);

  const gradeId = student.section.gradeId;

  // Structures and exam routines depend on gradeId from student, fetched separately
  const [gradeStructures, gradeExamRoutines] = await Promise.all([
    repository.listLedgerRates(gradeId, academicYearId),
    repository.listLedgerExamDates(gradeId),
  ]);

  const start = startMonthFor(student);
  const obligations = feeObligations(gradeStructures, individualAssignments, overrides, buildExamMonthMap(gradeExamRoutines), start);
  const allocatePayment = createFeePaymentAllocator(payments);
  const month = validation.resolveTimelineMonth(query.month);
  const applicableFees = rowsAtMonth([...gradeStructures, ...individualAssignments.filter(fee => fee.frequency !== "STOCK")], month);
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

  return {
      student: {
        id: student.id,
        name: student.name,
        rollNo: student.rollNo,
        className: student.section.grade.name,
        section: student.section.name,
      },
      studentCredit,
      feeStartMonth: nepaliMonths[start - 1],
      monthGrid,
      fixedFees,
      scholarshipCategories,
      unappliedScholarships,
      recentPayments,
    };
}

export async function getReceipt(schoolId: string, params: { receiptNumber: string; canCorrect?: boolean }) {
  const payments = await repository.findReceiptPayments(schoolId, params.receiptNumber);
  if (!payments.length) throw new NotFoundError("Receipt not found");

  const first = payments[0];
  const school = first.receiptSchool ?? await repository.findHistoricalReceiptSchool(schoolId);
  const items = payments.map(p => ({ category: p.receiptCategoryName ?? p.feeCategory.name, amount: p.amount, paidMonth: p.paidMonth }));
  const corrections = payments.flatMap((payment, index) => payment.deletedAt ? [{
    ...items[index], date: payment.correctionDate,
  }] : []);
  const correctedPayments = payments.filter(p => p.deletedAt);
  const audits = correctedPayments.length ? await repository.findReceiptCorrectionAudits(schoolId, correctedPayments.map(p => p.id)) : [];
  const auditByPayment = new Map(audits.map(audit => [audit.entityId, audit]));
  const correctionHistory = correctedPayments.map(p => {
    const audit = auditByPayment.get(p.id);
    const detail = audit?.detail;
    const info = detail && typeof detail === "object" && !Array.isArray(detail) ? detail : null;
    return {
      category: p.receiptCategoryName ?? p.feeCategory.name, amount: p.amount, paidMonth: p.paidMonth,
      date: p.correctionDate, correctedAt: p.deletedAt,
      correctedBy: typeof info?.correctedByEmail === "string" ? info.correctedByEmail : audit?.user.email ?? null,
      reason: typeof info?.reason === "string" ? info.reason : null,
    };
  });
  const stockCategories=payments.filter(p=>p.feeCategory.stockLabel).map(p=>p.feeCategoryId);
  const charges=params.canCorrect&&stockCategories.length?await repository.listReceiptStockCorrectionCharges(schoolId,first.studentId,first.academicYearId,stockCategories):[];
  const correctable=new Set(charges.filter(c=>c.feeCategory.feePayments.reduce((sum,p)=>sum.plus(p.amount),new Prisma.Decimal(0)).lte(c.amount)).map(c=>c.feeCategoryId));
  const hasReturnedStock=Boolean(params.canCorrect&&payments.some(p=>!p.deletedAt&&p.feeCategory.stockLabel&&!correctable.has(p.feeCategoryId)));
  const correctionOptions = params.canCorrect && !first.student.archivedAt ? payments.flatMap((p, index) =>
    !p.deletedAt && (!p.feeCategory.stockLabel||correctable.has(p.feeCategoryId)) ? [{ paymentId: p.id, ...items[index] }] : [],
  ) : [];
  const totalAmount = payments.reduce((sum, p) => sum.plus(p.amount), new Prisma.Decimal(0)).toNumber();
  return {
      brand: feeDocumentBrand(),
      printAllowed: !first.externalReceipt && process.env.FEE_RECEIPT_PRINTING !== "disabled",
      externalReceipt: first.externalReceipt,
      receiptNumber: params.receiptNumber, school: school ?? {}, student: receiptStudentDetails(first),
      paymentDate: first.paymentDate, paymentMethod: first.paymentMethod, remarks: first.remarks, receivedFrom: first.receivedFrom,
      items, totalAmount, corrections, correctionHistory, correctionOptions, hasReturnedStock, ...feeReceiptTiming(payments),
    };
}

export async function months() {
  // Returns a plain array — mobile client expects string[]
  return nepaliMonths;
}

export async function invoice(schoolId: string, params: { studentId: string }, query: ReturnType<typeof validation.invoiceQuery>) {
  const { academicYearId, month } = query;
  await verifyStudent(params.studentId, schoolId);
  await verifyAcademicYear(academicYearId, schoolId);

  const invoice = await buildInvoice(params.studentId, academicYearId, month);
  if (query.headerOnly) return { school: await repository.findNoticePrintHeader(schoolId) ?? {}, brand: feeDocumentBrand(), ...invoice };
  const school = await repository.findInvoiceSchool(schoolId);

  return { school: school ? await withPrivateLogo(sanitizeSchool(school), schoolId) : {}, brand: feeDocumentBrand(), ...invoice };
}

export async function bulkInvoices(schoolId: string, query: ReturnType<typeof validation.bulkInvoicesQuery>) {
  const { sectionId, academicYearId, month } = query;
  await Promise.all([
    verifySection(sectionId, schoolId),
    verifyAcademicYear(academicYearId, schoolId),
  ]);

  const students = await repository.listInvoiceStudents(sectionId);

  // Do not silently print a partial class if calculation of any notice fails.
  const results = await Promise.all(students.map(student => buildInvoice(student.id, academicYearId, month)));
  const school = await repository.findNoticePrintHeader(schoolId);
  return results.filter(invoice => !invoice.beforeFeeStart).map(invoice => ({ ...invoice, school: school ?? {}, brand: feeDocumentBrand() }));
}
