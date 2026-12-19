import prisma from "../../utils/prisma";
import { feeStartSelection } from "./feeObligations.service";
import { receiptSchoolSelect,receiptStudentSelect } from "./feeReceiptSnapshot.service";

export function findHistoricalReceiptSchool(schoolId: string) {
  return prisma.school.findUnique({ where: { id: schoolId }, select: receiptSchoolSelect });
}

export function findSection(sectionId: unknown) {
  return prisma.section.findUniqueOrThrow({ where: { id: String(sectionId) }, include: { grade: true } });
}

export function listOverviewStudents(sectionId: unknown, academicYearId: unknown) {
  return prisma.student.findMany({
    where: { sectionId: String(sectionId), isActive: true, status: "ACTIVE" },
    select: { id: true, name: true, rollNo: true, feeStarts: feeStartSelection(String(academicYearId)) },
    orderBy: { rollNo: "asc" },
  });
}

export function listOverviewRates(gradeId: string, academicYearId: unknown) {
  return prisma.feeStructure.findMany({
    where: { gradeId: gradeId, academicYearId: String(academicYearId) },
    include: { feeCategory: true, examType: true },
  });
}

export function listOverviewExams(gradeId: string) {
  return prisma.examRoutine.findMany({ where: { gradeId: gradeId } });
}

export function listOverviewOverrides(studentIds: string[], academicYearId: unknown) {
  return prisma.studentFeeOverride.findMany({
    where: { studentId: { in: studentIds }, academicYearId: String(academicYearId) },
  });
}

export function listOverviewPayments(studentIds: string[], academicYearId: unknown) {
  return prisma.feePayment.findMany({
    where: { studentId: { in: studentIds }, academicYearId: String(academicYearId), deletedAt: null },
  });
}

export function listOverviewAssignments(studentIds: string[], academicYearId: unknown) {
  return prisma.studentFeeAssignment.findMany({
    where: { studentId: { in: studentIds }, academicYearId: String(academicYearId) },
  });
}

export function findLedgerStudent(studentId: string, academicYearId: unknown) {
  return prisma.student.findUniqueOrThrow({
    where: { id: studentId },
    include: { feeStarts: feeStartSelection(String(academicYearId)), section: { include: { grade: true } } },
  });
}

export function listLedgerOverrides(studentId: string, academicYearId: unknown) {
  return prisma.studentFeeOverride.findMany({
    where: { studentId, academicYearId: String(academicYearId) },
    include: { feeCategory: { select: { id: true, name: true } } },
  });
}

export function listLedgerPayments(studentId: string, academicYearId: unknown) {
  return prisma.feePayment.findMany({
    where: { studentId, academicYearId: String(academicYearId), deletedAt: null },
    include: { notice: { select: { reference: true } }, feeCategory: { select: { name: true } } },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
  });
}

export function listLedgerAssignments(studentId: string, academicYearId: unknown) {
  return prisma.studentFeeAssignment.findMany({
    where: { studentId, academicYearId: String(academicYearId) },
    include: { feeCategory: true },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
}

export function listLedgerRates(gradeId: string, academicYearId: unknown) {
  return prisma.feeStructure.findMany({
    where: { gradeId, academicYearId: String(academicYearId) },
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
      student: { select: receiptStudentSelect },
      feeCategory: { select: { name: true } },
      academicYear: { select: { yearBS: true } },
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
}

export function findInvoiceSchool(schoolId: string) {
  return prisma.school.findFirst({ where: { id: schoolId } });
}

export function listInvoiceStudents(sectionId: unknown) {
  return prisma.student.findMany({
    where: { sectionId: String(sectionId), isActive: true, status: "ACTIVE" },
    orderBy: { rollNo: "asc" },
  });
}
