import { Prisma } from "@prisma/client";
import prisma from "../../utils/prisma";
import { AppError } from "../../errors/errorHandler";
import { lockBooks } from "../accounting/accounting.service";
import { todayInNepalBS } from "./feeReceiptDate.service";
import { feeStartSelection, startMonthFor, buildExamMonthMap, nepaliMonths, feeObligations, createFeePaymentAllocator, feeAllocationKey, feeMinorUnits, feeRupees, sumFeeAmounts } from "./feeObligations.service";

type FeeItem = {
  feeCategoryId: string;
  category: string;
  amount: number;
  paidMonth?: string;
};

export type InvoiceResult = {
  feeStartMonth: string; beforeFeeStart: boolean;
  student: { name: string; nameNp: string | null; className: string; section: string; rollNo: number | null };
  month: string;
  yearBS: string;
  arrearItems: FeeItem[];
  currentItems: FeeItem[];
  otherItems: FeeItem[];
  monthlyRates: { feeCategoryId: string; category: string; amount: number }[];
  advanceMonths: string[];
  advanceItemsByMonth: Record<string, FeeItem[]>;
  totalArrears: number;
  totalCurrent: number;
  totalOther: number;
  grandTotal: number;
};

export async function buildInvoice(
  studentId: string,
  academicYearId: string,
  month: string,
  db: Prisma.TransactionClient = prisma,
): Promise<InvoiceResult> {
  const monthIndex = nepaliMonths.indexOf(month);
  if (monthIndex === -1) throw new AppError("Invalid month");

  // Fetch everything in parallel
  const [student, academicYear, overrides, payments, individualAssignments] = await Promise.all([
    db.student.findUniqueOrThrow({
      where: { id: studentId },
      include: { feeStarts: feeStartSelection(academicYearId), section: { include: { grade: true } } },
    }),
    db.academicYear.findUnique({ where: { id: academicYearId } }),
    db.studentFeeOverride.findMany({ where: { studentId, academicYearId } }),
    db.feePayment.findMany({ where: { studentId, academicYearId, deletedAt: null } }),
    db.studentFeeAssignment.findMany({
      where: { studentId, academicYearId },
      include: { feeCategory: true },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    }),
  ]);

  const gradeId = student.section.gradeId;

  // These need gradeId from student, so fetch after
  const [structures, examRoutines] = await Promise.all([
    db.feeStructure.findMany({
      where: { gradeId, academicYearId },
      include: { feeCategory: true, examType: true },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    }),
    db.examRoutine.findMany({ where: { gradeId } }),
  ]);

  const start = startMonthFor(student);
  const obligations = feeObligations(structures, individualAssignments, overrides, buildExamMonthMap(examRoutines), start);
  const allocate = createFeePaymentAllocator(payments);
  const arrearItems: FeeItem[] = [];
  const currentItems: FeeItem[] = [];
  const otherItems: FeeItem[] = [];
  const advanceItemsByMonth: Record<string, FeeItem[]> = {};

  for (const fee of obligations) {
    if (fee.dueMonth > monthIndex + 1 && fee.frequency !== "MONTHLY") continue;
    const paid = allocate(fee.feeCategoryId, fee.paidMonth, fee.amount);
    const amount = feeRupees(feeMinorUnits(fee.amount) - feeMinorUnits(paid));
    if (amount <= 0) continue;
    const item: FeeItem = {
      feeCategoryId: fee.feeCategoryId, amount,
      category: fee.examName ? `${fee.category} (${fee.examName})` : fee.category!,
      ...(fee.paidMonth ? { paidMonth: fee.paidMonth } : {}),
    };
    if (fee.frequency !== "MONTHLY") otherItems.push(item);
    else if (fee.dueMonth < monthIndex + 1) arrearItems.push(item);
    else if (fee.paidMonth === month) currentItems.push(item);
    else (advanceItemsByMonth[fee.paidMonth!] ??= []).push(item);
  }

  const totalArrears = sumFeeAmounts(arrearItems, fee => fee.amount);
  const totalCurrent = sumFeeAmounts(currentItems, fee => fee.amount);
  const totalOther = sumFeeAmounts(otherItems, fee => fee.amount);

  return {
    feeStartMonth: nepaliMonths[start - 1], beforeFeeStart: monthIndex + 1 < start,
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
    monthlyRates: obligations.filter(fee => fee.frequency === "MONTHLY" && fee.paidMonth === month).map(fee => ({
      feeCategoryId: fee.feeCategoryId, category: fee.category!, amount: fee.amount,
    })),
    advanceMonths: Object.keys(advanceItemsByMonth),
    advanceItemsByMonth,
    totalArrears,
    totalCurrent,
    totalOther,
    grandTotal: sumFeeAmounts([totalArrears, totalCurrent, totalOther], amount => amount),
  };
}

export function noticeAmounts(snapshot: InvoiceResult) {
  const amounts = new Map<string, number>();
  for (const item of [...snapshot.arrearItems, ...snapshot.currentItems, ...snapshot.otherItems]) {
    const key = feeAllocationKey(item.feeCategoryId, item.paidMonth ?? null);
    amounts.set(key, (amounts.get(key) ?? 0) + feeMinorUnits(item.amount));
  }
  return amounts;
}

// Printing again returns the original document, even after a payment or a fee change.
export async function issueNotice(schoolId: string, academicYearId: string, studentId: string, month: string, issuedBy: string, dueDate?: string) {
  return prisma.$transaction(async tx => {
    await lockBooks(tx, schoolId);
    const period = { schoolId, academicYearId, month };
    const existing = await tx.feeNotice.findFirst({ where: { ...period, studentId } });
    if (existing) return existing.cancelledAt ? null : existing.snapshot;
    const school = await tx.school.findUniqueOrThrow({
      where: { id: schoolId }, select: { name: true, nameNp: true, address: true, phone: true },
    });
    const invoice = await buildInvoice(studentId, academicYearId, month, tx);
    if (invoice.beforeFeeStart) return null;
    const last = await tx.feeNotice.aggregate({ where: period, _max: { sequence: true } });
    const sequence = (last._max.sequence ?? 0) + 1;
    const monthCode = String(nepaliMonths.indexOf(month) + 1).padStart(2, "0");
    const reference = `FN-${invoice.yearBS}-${monthCode}-${String(sequence).padStart(6, "0")}`;
    const snapshot = { ...invoice, reference, school, version: 1, dueDate: dueDate ?? null, noticeDate: todayInNepalBS() };
    const notice = await tx.feeNotice.create({ data: { ...period, studentId, sequence, issuedBy, reference, snapshot, dueDate } });
    await tx.auditLog.create({ data: { userId: issuedBy, entity: "FeeNotice", entityId: notice.id,
      action: "NOTICE_ISSUED", detail: { reference, month, version: 1 } } });
    return snapshot;
  });
}
