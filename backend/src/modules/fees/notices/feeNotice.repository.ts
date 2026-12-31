import { Prisma } from "@prisma/client";
import prisma from "../../../utils/prisma";
import { feeStartSelection } from "../billing/feeObligations.service";

export function findInvoiceStudent(db: Prisma.TransactionClient | undefined, studentId: string, academicYearId: string) {
  return (db ?? prisma).student.findUniqueOrThrow({
    where: { id: studentId, archivedAt: null },
    include: { feeStarts: feeStartSelection(academicYearId), section: { include: { grade: true } } },
  });
}

export function findInvoiceYear(db: Prisma.TransactionClient | undefined, academicYearId: string) {
  return (db ?? prisma).academicYear.findUnique({ where: { id: academicYearId } });
}

export function listInvoiceOverrides(db: Prisma.TransactionClient | undefined, studentId: string, academicYearId: string) {
  return (db ?? prisma).studentFeeOverride.findMany({ where: { studentId, academicYearId } });
}

export function listInvoicePayments(db: Prisma.TransactionClient | undefined, studentId: string, academicYearId: string) {
  return (db ?? prisma).feePayment.findMany({ where: { studentId, academicYearId, deletedAt: null } });
}

export function listInvoiceAssignments(db: Prisma.TransactionClient | undefined, studentId: string, academicYearId: string) {
  return (db ?? prisma).studentFeeAssignment.findMany({
    where: { studentId, academicYearId },
    include: { feeCategory: true },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
}

export function listInvoiceStructure(db: Prisma.TransactionClient | undefined, gradeId: string, academicYearId: string) {
  return (db ?? prisma).feeStructure.findMany({
    where: { gradeId, academicYearId },
    include: { feeCategory: true, examType: true },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
}

export function listInvoiceExams(db: Prisma.TransactionClient | undefined, gradeId: string) {
  return (db ?? prisma).examRoutine.findMany({ where: { gradeId } });
}

export function findIssuedNotice(tx: Prisma.TransactionClient, period: { schoolId: string; academicYearId: string; month: string }, studentId: string) {
  return tx.feeNotice.findFirst({ where: { ...period, studentId } });
}

export function findNoticeSchool(tx: Prisma.TransactionClient, schoolId: string) {
  return tx.school.findUniqueOrThrow({
    where: { id: schoolId }, select: { name: true, nameNp: true, address: true, phone: true },
  });
}

export function findLastSequence(tx: Prisma.TransactionClient, period: { schoolId: string; academicYearId: string; month: string }) {
  return tx.feeNotice.aggregate({ where: period, _max: { sequence: true } });
}

export function createNotice(tx: Prisma.TransactionClient, data: Prisma.FeeNoticeUncheckedCreateInput) {
  return tx.feeNotice.create({ data: data });
}

export function recordNoticeAudit(tx: Prisma.TransactionClient, data: Prisma.AuditLogUncheckedCreateInput) {
  return tx.auditLog.create({ data: data });
}
