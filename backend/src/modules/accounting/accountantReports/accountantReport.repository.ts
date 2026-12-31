import { receiptStudentSelect } from "../../fees/payments/feeReceiptSnapshot.service";
import { feeStartSelection } from "../../fees/billing/feeObligations.service";
import { Prisma } from "@prisma/client";
import prisma from "../../../utils/prisma";

type DailyMoney = { date: string; method: string | null; amount: Prisma.Decimal };

export function sumDailyReceipts(schoolId: string, yearPrefix: string, dateVariants: string[]) {
  return prisma.$queryRaw<DailyMoney[]>`
    SELECT p.payment_date AS date, p.payment_method AS method, SUM(ROUND(p.amount::numeric, 2)) AS amount
    FROM fee_payments p JOIN academic_years y ON y.id = p.academic_year_id
    WHERE y.school_id = ${schoolId}
      AND p.payment_method IS DISTINCT FROM 'STUDENT_CREDIT'
      AND (p.deleted_at IS NULL OR p.correction_date IS NOT NULL)
      AND (p.payment_date LIKE ${yearPrefix} OR p.payment_date IN (${Prisma.join(dateVariants)}))
    GROUP BY p.payment_date, p.payment_method
  `;
}

export function listDailyReceiptHeaders(where: Prisma.FeePaymentWhereInput) {
  return prisma.feePayment.findMany({
    where: where,
    select: { id: true, receiptNumber: true, paymentDate: true },
  });
}

export function sumDailyCorrections(schoolId: string, yearPrefix: string, dates: string[]) {
  return prisma.$queryRaw<DailyMoney[]>`
    SELECT p.correction_date AS date, p.payment_method AS method, -SUM(ROUND(p.amount::numeric, 2)) AS amount
    FROM fee_payments p JOIN academic_years y ON y.id = p.academic_year_id
    WHERE y.school_id = ${schoolId}
      AND p.payment_method IS DISTINCT FROM 'STUDENT_CREDIT'
      AND (p.correction_date LIKE ${yearPrefix} OR p.correction_date IN (${Prisma.join(dates)}))
    GROUP BY p.correction_date, p.payment_method
  `;
}

export function sumDailyStudentRefunds(tx:Prisma.TransactionClient,schoolId:string,yearPrefix:string,dates:string[]){
  return tx.$queryRaw<DailyMoney[]>`
    SELECT j.posting_date AS date, e.refund_method AS method, SUM(e.amount) AS amount
    FROM student_credit_entries e JOIN accounting_journals j ON j.id=e.journal_id AND j.school_id=e.school_id
    WHERE e.school_id=${schoolId} AND e.kind IN ('REFUND','REFUND_REVERSAL')
      AND (j.posting_date LIKE ${yearPrefix} OR j.posting_date IN (${Prisma.join(dates)}))
    GROUP BY j.posting_date,e.refund_method
  `;
}

export function listCashBookRefunds(tx:Prisma.TransactionClient, schoolId:string,date:string,academicYearId?:string) {
  return tx.studentCreditEntry.findMany({where:{schoolId,kind:{in:["REFUND","REFUND_REVERSAL"]},...(academicYearId?{academicYearId}:{}),journal:{postingDate:date}},
    select:{id:true,kind:true,amount:true,reason:true,refundMethod:true,student:{select:{name:true}},journal:{select:{fiscalRef:true}}},orderBy:{journal:{number:"asc"}}});
}

export function listCashBookPayments(where: Prisma.FeePaymentWhereInput) {
  return prisma.feePayment.findMany({
    where: where,
    include: { student: { select: receiptStudentSelect }, feeCategory: { select: { name: true } } },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
}

export function groupReceiptHeaders(tx: Prisma.TransactionClient, where: Prisma.FeePaymentWhereInput, pageNum: number, pageSize: number) {
  return tx.feePayment.groupBy({
    by: ["receiptNumber"],
    where: { AND: [where, { receiptNumber: { not: null } }] },
    _max: { createdAt: true },
    orderBy: [{ _max: { createdAt: "desc" } }, { receiptNumber: "desc" }],
    skip: (pageNum - 1) * pageSize,
    take: pageSize + 1,
  });
}

export function listPaymentHistory(tx: Prisma.TransactionClient, where: Prisma.FeePaymentWhereInput, grouped: boolean, pageNum: number, pageSize: number) {
  return tx.feePayment.findMany({
    where: where,
    include: {
      notice: { select: { reference: true } },
      student: {
        select: receiptStudentSelect,
      },
      feeCategory: { select: { id: true, name: true } },
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    ...(grouped ? {} : { skip: (pageNum - 1) * pageSize, take: pageSize }),
  });
}

export function countPaymentHistory(tx: Prisma.TransactionClient, where: Prisma.FeePaymentWhereInput) {
  return tx.feePayment.count({ where });
}

export function listDefaulterStudents(studentWhere: Prisma.StudentWhereInput, yearId: string, summaryOnly: boolean) {
  return prisma.student.findMany({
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
}

export function listYearStructures(yearId: string, gradeIds: string[]) {
  return prisma.feeStructure.findMany({ where: { academicYearId: yearId, gradeId: { in: gradeIds } } });
}

export function listExamDates(gradeIds: string[]) {
  return prisma.examRoutine.findMany({
    where: { gradeId: { in: gradeIds } },
    select: { gradeId: true, examTypeId: true, examDate: true },
  });
}

export function listObligationPayments(studentScope: Prisma.FeePaymentWhereInput) {
  return prisma.feePayment.findMany({
    where: { ...studentScope, deletedAt: null },
    select: { studentId: true, feeCategoryId: true, paidMonth: true, amount: true },
  });
}

export function listStudentOverrides(studentScope: Prisma.StudentFeeOverrideWhereInput) {
  return prisma.studentFeeOverride.findMany({ where: studentScope });
}

export function listStudentAssignments(studentScope: Prisma.StudentFeeAssignmentWhereInput) {
  return prisma.studentFeeAssignment.findMany({ where: studentScope });
}

export function listDiscounts(academicYearId: string) {
  return prisma.studentFeeOverride.findMany({
    where: { academicYearId },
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
}

export function listMonthlyPayments(paymentWhere: Prisma.FeePaymentWhereInput) {
  return prisma.feePayment.findMany({
    where: paymentWhere,
    include: {
      feeCategory: { select: { name: true, stockLabel: true } },
    },
    orderBy: [{createdAt:"asc"},{id:"asc"}],
  });
}

export function listGradeFeesAndStudents(yearId: string) {
  return prisma.grade.findMany({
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
}

export function listGradeStudentCounts(academicYearId: string) {
  return prisma.grade.findMany({
    where: { academicYearId },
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
}

export function listStockFeeCaps(yearId:string,schoolId:string,categoryIds:string[]) {
  return prisma.studentFeeAssignment.findMany({where:{academicYearId:yearId,academicYear:{schoolId},frequency:"STOCK",feeCategoryId:{in:categoryIds}},select:{studentId:true,feeCategoryId:true,amount:true}});
}
