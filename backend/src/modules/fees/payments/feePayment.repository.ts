import { Prisma } from "@prisma/client";
import prisma from "../../../utils/prisma";
import { feeStartSelection } from "../billing/feeObligations.service";
import { receiptSchoolSelect,receiptStudentSelect } from "./feeReceiptSnapshot.service";

export function fetchGradeRates(tx: Prisma.TransactionClient, gradeId: string, academicYearId: string) {
  return tx.feeStructure.findMany({ where: { gradeId, academicYearId } });
}

export function fetchExamDates(tx: Prisma.TransactionClient, gradeId: string) {
  return tx.examRoutine.findMany({ where: { gradeId }, select: { examDate: true, examTypeId: true } });
}

export function listPayments(where: Prisma.FeePaymentWhereInput, pageNum: number, pageSize: number) {
  return prisma.feePayment.findMany({
    where,
    include: {
      student: { select: { id: true, name: true, rollNo: true } },
      feeCategory: { select: { id: true, name: true } },
    },
    orderBy: { createdAt: "desc" },
    skip: (pageNum - 1) * pageSize,
    take: pageSize,
  });
}

export function countPayments(where: Prisma.FeePaymentWhereInput) {
  return prisma.feePayment.count({ where });
}

export function findFeeStartStudent(tx: Prisma.TransactionClient, studentId: string, academicYearId: string, schoolId: string) {
  return tx.student.findFirst({
    where: { id: studentId, archivedAt: null, section: { grade: { academicYearId, academicYear: { schoolId } } } },
    select: { section: { select: { gradeId: true } }, feeStarts: feeStartSelection(academicYearId) },
  });
}

export function findEarlierNotice(tx: Prisma.TransactionClient, where: Prisma.FeeNoticeWhereInput) {
  return tx.feeNotice.findFirst({
    where: where,
  });
}

export function listPaymentsForStart(tx: Prisma.TransactionClient, where: { studentId: string; academicYearId: string }) {
  return tx.feePayment.findMany({ where: { ...where, deletedAt: null } });
}

export function listAssignmentsForStart(tx: Prisma.TransactionClient, where: { studentId: string; academicYearId: string }) {
  return tx.studentFeeAssignment.findMany({ where });
}

export function listOverridesForStart(tx: Prisma.TransactionClient, where: { studentId: string; academicYearId: string }) {
  return tx.studentFeeOverride.findMany({ where });
}

export function upsertFeeStart(tx: Prisma.TransactionClient, where: { studentId: string; academicYearId: string }, month: number) {
  return tx.studentFeeStart.upsert({
    where: { studentId_academicYearId: where }, create: { ...where, month }, update: { month },
  });
}

export function recordFeeStartAudit(tx: Prisma.TransactionClient, data: Prisma.AuditLogUncheckedCreateInput) {
  return tx.auditLog.create({ data: data });
}

export function findPostedPaymentRequest(tx: Prisma.TransactionClient, schoolId: string, postingKey: string) {
  return tx.accountingJournal.findUnique({
    where: { schoolId_requestKey: { schoolId, requestKey: postingKey } },
    select: { requestHash: true, feeReceiptNumber: true },
  });
}

type StudentFeePeriod = { studentId: string; academicYearId: string };

export function findExternalReceipt(tx: Prisma.TransactionClient, scope: StudentFeePeriod, externalReceipt: string) {
  return tx.feePayment.findFirst({
    where: { ...scope, externalReceipt, deletedAt: null, receiptNumber: { not: null } },
    select: { receiptNumber: true },
  });
}

export function listSameDayReceiptLines(tx: Prisma.TransactionClient, scope: StudentFeePeriod, paymentDate: string) {
  return tx.feePayment.findMany({
    where: { ...scope, paymentDate, deletedAt: null, receiptNumber: { not: null } },
    select: { receiptNumber: true, feeCategoryId: true, amount: true, paidMonth: true, paymentMethod: true },
    orderBy: [{ createdAt: "desc" }, { receiptNumber: "desc" }],
  });
}

export function listActiveNotices(tx: Prisma.TransactionClient, schoolId: string, studentId: string, academicYearId: string) {
  return tx.feeNotice.findMany({
    where: { schoolId, studentId, academicYearId, cancelledAt: null },
    orderBy: { issuedAt: "desc" }, select: { id: true, version: true, reference: true, snapshot: true },
  });
}

export function findReceiptStudent(tx: Prisma.TransactionClient, studentId: string, schoolId: string, academicYearId: string) {
  return tx.student.findFirst({
    where: { id: studentId, archivedAt: null, section: { grade: { academicYear: { schoolId } } } },
    select: { ...receiptStudentSelect, feeStarts: feeStartSelection(academicYearId), section: { select: { name: true, grade: { select: { id: true, name: true, academicYear: { select: { yearBS: true } } } } } } },
  });
}

export function findAcademicYear(tx: Prisma.TransactionClient, academicYearId: string, schoolId: string) {
  return tx.academicYear.findFirst({ where: { id: academicYearId, schoolId }, select: { id: true, yearBS: true } });
}

export function findReceiptSchool(tx: Prisma.TransactionClient, schoolId: string) {
  return tx.school.findUniqueOrThrow({ where: { id: schoolId }, select: { ...receiptSchoolSelect, code: true } });
}

export function listReceiptCategories(tx: Prisma.TransactionClient, categoryIds: string[], schoolId: string) {
  return tx.feeCategory.findMany({ where: { id: { in: categoryIds }, schoolId }, select: { id: true, name: true, stockLabel: true } });
}

export function listReceiptOverrides(tx: Prisma.TransactionClient, studentId: string, academicYearId: string) {
  return tx.studentFeeOverride.findMany({ where: { studentId, academicYearId } });
}

export function listReceiptAssignments(tx: Prisma.TransactionClient, studentId: string, academicYearId: string) {
  return tx.studentFeeAssignment.findMany({ where: { studentId, academicYearId } });
}

export function listExistingPayments(tx: Prisma.TransactionClient, studentId: string, academicYearId: string, categoryIds: string[]) {
  return tx.feePayment.findMany({
    where: { studentId, academicYearId, deletedAt: null, feeCategoryId: { in: categoryIds } },
    select: { feeCategoryId: true, paidMonth: true, amount: true },
  });
}

export function nextReceiptCounter(tx: Prisma.TransactionClient, schoolId: string) {
  return tx.$queryRaw<{ last_value: bigint }[]>`
    INSERT INTO receipt_counters (school_id, last_value)
    VALUES (${schoolId}, 1)
    ON CONFLICT (school_id) DO UPDATE
    SET last_value = receipt_counters.last_value + 1
    RETURNING last_value
  `;
}

export function createPayment(tx: Prisma.TransactionClient, data: Prisma.FeePaymentUncheckedCreateInput) {
  return tx.feePayment.create({
    data: data,
  });
}

export function recordPaymentsAudit(tx: Prisma.TransactionClient, data: Prisma.AuditLogCreateManyInput[]) {
  return tx.auditLog.createMany({
    data: data,
  });
}

export function findPaymentForCorrection(tx: Prisma.TransactionClient, id: string, schoolId: string) {
  return tx.feePayment.findFirst({
    where: { id: id, academicYear: { schoolId } },
    include: { feeCategory: { select: { stockLabel: true } }, student: { select: { archivedAt: true } } },
  });
}

export function findOriginalJournal(tx: Prisma.TransactionClient, schoolId: string, receiptNumber: string) {
  return tx.accountingJournal.findUnique({
    where: { schoolId_feeReceiptNumber: { schoolId, feeReceiptNumber: receiptNumber } },
    select: { lines: { select: { ledgerId: true, debit: true } } },
  });
}

export function findIncomeLedger(tx: Prisma.TransactionClient, schoolId: string, categoryId: string) {
  return tx.accountingLedger.findUniqueOrThrow({
    where: { schoolId_feeIncomeCategoryId: { schoolId, feeIncomeCategoryId: categoryId } },
    select: { id: true },
  });
}

export function findClearingLedger(tx: Prisma.TransactionClient, schoolId: string) {
  return tx.accountingLedger.findUniqueOrThrow({
    where: { schoolId_feeRole: { schoolId, feeRole: "RECEIPTS_CLEARING" } },
    select: { id: true },
  });
}

export function markPaymentCorrected(tx: Prisma.TransactionClient, id: string, correctionDate: string) {
  return tx.feePayment.update({ where: { id: id }, data: { deletedAt: new Date(), correctionDate } });
}

export function recordCorrectionAudit(tx: Prisma.TransactionClient, data: Prisma.AuditLogUncheckedCreateInput) {
  return tx.auditLog.create({
    data: data,
  });
}


export const canonicalBankReference = (reference: string) => reference.normalize("NFKC").trim().toUpperCase().replace(/\s+/g, "");
export async function findSchoolBankReference(tx: Prisma.TransactionClient, schoolId:string, reference:string) {
  const rows=await tx.$queryRaw<{receiptNumber:string|null}[]>`SELECT fp.receipt_number AS "receiptNumber" FROM fee_payments fp JOIN academic_years ay ON ay.id=fp.academic_year_id WHERE ay.school_id=${schoolId} AND fp.deleted_at IS NULL AND fp.external_receipt IS NOT NULL AND regexp_replace(upper(normalize(fp.external_receipt,NFKC)),'[[:space:]]+','','g')=${canonicalBankReference(reference)} LIMIT 1`;
  return rows[0];
}
