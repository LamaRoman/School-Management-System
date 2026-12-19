import type { Prisma } from "@prisma/client";
import prisma from "../../../utils/prisma";
import type { AdmissionQuery, UpdateAdmission } from "./admission.validation";

const applyingForGrade = { select: { id: true, name: true } } as const;
const reviewedBy = { select: { id: true, email: true } } as const;
const detail = { applyingForGrade, reviewedBy, academicYear: { select: { id: true, yearBS: true } } } as const;

function scopedAdmission(schoolId: string, id: string) {
  return { id, academicYear: { schoolId } };
}

export function list(schoolId: string, filters: AdmissionQuery) {
  return prisma.admission.findMany({
    where: {
      academicYear: { schoolId },
      status: filters.status,
      academicYearId: filters.academicYearId,
      applyingForGradeId: filters.gradeId,
    },
    include: detail,
    orderBy: { createdAt: "desc" },
  });
}

export function findDetail(schoolId: string, id: string) {
  return prisma.admission.findUniqueOrThrow({ where: scopedAdmission(schoolId, id), include: detail });
}

export function find(schoolId: string, id: string) {
  return prisma.admission.findUniqueOrThrow({ where: scopedAdmission(schoolId, id) });
}

export function create(data: Prisma.AdmissionUncheckedCreateInput) {
  return prisma.admission.create({ data, include: { applyingForGrade } });
}

export function update(schoolId: string, id: string, data: UpdateAdmission) {
  return prisma.admission.update({
    where: { ...scopedAdmission(schoolId, id), status: { not: "ENROLLED" } },
    data,
    include: { applyingForGrade, reviewedBy },
  });
}

export function review(
  schoolId: string,
  id: string,
  data: Pick<Prisma.AdmissionUncheckedUpdateInput, "status" | "reviewedById" | "reviewedDate" | "remarks">,
  includeDetails: boolean,
) {
  return prisma.admission.update({
    where: { ...scopedAdmission(schoolId, id), status: "PENDING" },
    data,
    include: includeDetails ? { applyingForGrade, reviewedBy } : undefined,
  });
}

export function inTransaction<T>(run: (tx: Prisma.TransactionClient) => Promise<T>) {
  return prisma.$transaction(run);
}

export function claimEnrollment(tx: Prisma.TransactionClient, schoolId: string, id: string) {
  return tx.admission.updateMany({
    where: { ...scopedAdmission(schoolId, id), status: "APPROVED" },
    data: { status: "ENROLLED" },
  });
}

export function findForEnrollment(tx: Prisma.TransactionClient, schoolId: string, id: string) {
  return tx.admission.findUniqueOrThrow({
    where: scopedAdmission(schoolId, id),
    include: { applyingForGrade: true, pendingPhoto: true },
  });
}

export function exists(tx: Prisma.TransactionClient, schoolId: string, id: string) {
  return tx.admission.findUnique({ where: scopedAdmission(schoolId, id), select: { id: true } });
}

export function findEnrollmentSection(
  tx: Prisma.TransactionClient, schoolId: string, sectionId: string, gradeId: string, academicYearId: string,
) {
  return tx.section.findFirst({
    where: { id: sectionId, gradeId, grade: { academicYearId, academicYear: { schoolId } } },
  });
}

export function createStudent(tx: Prisma.TransactionClient, data: Prisma.StudentUncheckedCreateInput) {
  return tx.student.create({ data });
}

export function recordFeeStart(tx: Prisma.TransactionClient, data: Prisma.AuditLogUncheckedCreateInput) {
  return tx.auditLog.create({ data });
}

export function detachPhoto(tx: Prisma.TransactionClient, admissionId: string) {
  return tx.admissionPhoto.delete({ where: { admissionId } });
}

export function remove(schoolId: string, id: string) {
  return prisma.admission.delete({
    where: { ...scopedAdmission(schoolId, id), status: { not: "ENROLLED" } },
    select: { pendingPhoto: true },
  });
}
