import type { Prisma } from "@prisma/client";
import prisma from "../../../utils/prisma";
import { feeStartSelection } from "./feeObligations.service";
import { receiptSchoolSelect,receiptStudentSelect } from "../payments/feeReceiptSnapshot.service";

export function findHistoricalReceiptSchool(schoolId: string) {
  return prisma.school.findUnique({ where: { id: schoolId }, select: receiptSchoolSelect });
}

export function findSection(sectionId: string) {
  return prisma.section.findUniqueOrThrow({ where: { id: sectionId }, include: { grade: true } });
}

export function listOverviewStudents(sectionId: string, academicYearId: string) {
  return prisma.student.findMany({
    where: { sectionId, isActive: true, status: "ACTIVE" },
    select: { id: true, name: true, rollNo: true, feeStarts: feeStartSelection(academicYearId) },
    orderBy: { rollNo: "asc" },
  });
}

export function listOverviewRates(gradeId: string, academicYearId: string) {
  return prisma.feeStructure.findMany({
    where: { gradeId: gradeId, academicYearId },
    include: { feeCategory: true, examType: true },
  });
}

export function listOverviewExams(gradeId: string) {
  return prisma.examRoutine.findMany({ where: { gradeId: gradeId } });
}

export function listOverviewOverrides(studentIds: string[], academicYearId: string) {
  return prisma.studentFeeOverride.findMany({
    where: { studentId: { in: studentIds }, academicYearId },
  });
}

export function listOverviewPayments(studentIds: string[], academicYearId: string) {
  return prisma.feePayment.findMany({
    where: { studentId: { in: studentIds }, academicYearId, deletedAt: null },
  });
}

export function listOverviewAssignments(studentIds: string[], academicYearId: string) {
  return prisma.studentFeeAssignment.findMany({
    where: { studentId: { in: studentIds }, academicYearId },
  });
}

export function findLedgerStudent(studentId: string, academicYearId: string) {
  return prisma.student.findUniqueOrThrow({
    where: { id: studentId, archivedAt: null },
    include: { feeStarts: feeStartSelection(academicYearId), section: { include: { grade: true } } },
  });
}

export function listLedgerOverrides(studentId: string, academicYearId: string) {
  return prisma.studentFeeOverride.findMany({
    where: { studentId, academicYearId },
    include: { feeCategory: { select: { id: true, name: true } } },
  });
}

export function listLedgerPayments(tx: Prisma.TransactionClient, studentId: string, academicYearId: string) {
  return tx.feePayment.findMany({
    where: { studentId, academicYearId, deletedAt: null },
    include: { notice: { select: { reference: true } }, feeCategory: { select: { name: true } } },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
  });
}

export function listLedgerAssignments(studentId: string, academicYearId: string) {
  return prisma.studentFeeAssignment.findMany({
    where: { studentId, academicYearId },
    include: { feeCategory: true },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
}

export function listLedgerRates(gradeId: string, academicYearId: string) {
  return prisma.feeStructure.findMany({
    where: { gradeId, academicYearId },
    include: { feeCategory: true, examType: true },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
}

export function listLedgerExamDates(gradeId: string) {
  return prisma.examRoutine.findMany({ where: { gradeId }, select: { examDate: true, examTypeId: true } });
}

export function findReceiptPayments(schoolId: string, receiptNumber: string) {
  return prisma.feePayment.findMany({
    where: { receiptNumber: receiptNumber, academicYear: { schoolId } },
    include: {
      student: { select: { ...receiptStudentSelect, archivedAt: true } },
      feeCategory: { select: { name: true, stockLabel:true } },
      academicYear: { select: { yearBS: true } },
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
}

export function findReceiptCorrectionAudits(schoolId: string, paymentIds: string[]) {
  return prisma.auditLog.findMany({
    where: { entity: "FeePayment", action: "PAYMENT_DELETED", entityId: { in: paymentIds }, user: { schoolId } },
    select: { entityId: true, detail: true, createdAt: true, user: { select: { email: true } } },
    orderBy: { createdAt: "asc" },
  });
}

export function findInvoiceSchool(schoolId: string) {
  return prisma.school.findFirst({ where: { id: schoolId } });
}

export function findNoticePrintHeader(schoolId: string) {
  return prisma.school.findUnique({ where: { id: schoolId }, select: { name: true, nameNp: true, address: true, phone: true } });
}

export function listInvoiceStudents(sectionId: string) {
  return prisma.student.findMany({
    where: { sectionId, isActive: true, status: "ACTIVE" },
    orderBy: { rollNo: "asc" },
  });
}

export function listReceiptStockCorrectionCharges(schoolId:string,studentId:string,academicYearId:string,categoryIds:string[]) {
  return prisma.studentFeeAssignment.findMany({where:{studentId,academicYearId,academicYear:{schoolId},feeCategoryId:{in:categoryIds},frequency:"STOCK"},
    select:{feeCategoryId:true,amount:true,feeCategory:{select:{feePayments:{where:{deletedAt:null},select:{amount:true}}}}}});
}
