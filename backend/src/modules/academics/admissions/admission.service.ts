import { randomUUID } from "node:crypto";
import { BusinessRuleError } from "../../../errors/BusinessRuleError";
import { ConflictError } from "../../../errors/ConflictError";
import { NotFoundError } from "../../../errors/NotFoundError";
import { nepaliMonths } from "../../fees/billing/feeObligations.service";
import { todayInNepalBS } from "../../fees/payments/feeReceiptDate.service";
import { verifyAcademicYear, verifyGrade, verifySection } from "../../schools/schoolScope";
import { validateStudentPhoto, uploadStudentPhoto, deleteStudentPhoto } from "../../upload/upload.service";
import * as admissions from "./admission.repository";
import { profileFieldsFrom } from "../../users/students/studentProfileFields";
import type {
  AdmissionQuery, CreateAdmission, EnrollAdmission, ReviewAdmission, UpdateAdmission,
} from "./admission.validation";

const gradeYearMismatch = "Choose a grade from the application's academic year";

export function list(schoolId: string, filters: AdmissionQuery) {
  return admissions.list(schoolId, filters);
}

export function get(schoolId: string, id: string) {
  return admissions.findDetail(schoolId, id);
}

export async function create(schoolId: string, input: CreateAdmission) {
  const grade = await verifyGrade(input.applyingForGradeId, schoolId);
  await verifyAcademicYear(input.academicYearId, schoolId);
  if (grade.academicYearId !== input.academicYearId) throw new BusinessRuleError(gradeYearMismatch);

  if (input.photo) await validateStudentPhoto(input.photo);
  const upload = input.photo ? await uploadStudentPhoto(input.photo, schoolId, randomUUID()) : undefined;
  try {
    return await admissions.create({
      pendingPhoto: upload ? { create: { photo: upload.url } } : undefined,
      studentName: input.studentName,
      studentNameNp: input.studentNameNp || null,
      dateOfBirth: input.dateOfBirth || null,
      gender: input.gender || null,
      fatherName: input.fatherName || null,
      motherName: input.motherName || null,
      guardianName: input.guardianName || null,
      guardianPhone: input.guardianPhone || null,
      ...profileFieldsFrom(input),
      address: input.address || null,
      previousSchool: input.previousSchool || null,
      applyingForGradeId: input.applyingForGradeId,
      academicYearId: input.academicYearId,
      appliedDate: input.appliedDate,
      remarks: input.remarks || null,
      status: "PENDING",
    });
  } catch (error) {
    if (upload) await deleteStudentPhoto(upload.url, schoolId);
    throw error;
  }
}

export function requireAdmission(schoolId: string, id: string) {
  return admissions.find(schoolId, id);
}

export async function update(schoolId: string, id: string, input: UpdateAdmission) {
  if (input.applyingForGradeId) {
    const grade = await verifyGrade(input.applyingForGradeId, schoolId);
    const admission = await admissions.find(schoolId, id);
    if (grade.academicYearId !== admission.academicYearId) throw new BusinessRuleError(gradeYearMismatch);
  }
  return admissions.update(schoolId, id, input);
}

export async function review(
  schoolId: string, id: string, userId: string, input: ReviewAdmission, decision: "approve" | "reject",
) {
  const admission = await admissions.find(schoolId, id);
  if (admission.status !== "PENDING") {
    throw new BusinessRuleError(`Cannot ${decision} — current status is ${admission.status}`);
  }

  const approved = decision === "approve";
  return admissions.review(schoolId, id, {
    status: approved ? "APPROVED" : "REJECTED",
    reviewedById: userId,
    reviewedDate: input.reviewedDate,
    remarks: input.remarks || admission.remarks,
  }, approved);
}

export async function enroll(schoolId: string, id: string, userId: string, input: EnrollAdmission) {
  const { sectionId, feeStartMonth } = input;
  const month = feeStartMonth ? nepaliMonths.indexOf(feeStartMonth) + 1 : Number(todayInNepalBS().split("/")[1]);
  await verifySection(sectionId, schoolId);

  const { admission, section, student } = await admissions.inTransaction(async tx => {
    const claimed = await admissions.claimEnrollment(tx, schoolId, id);
    if (!claimed.count) {
      if (!await admissions.exists(tx, schoolId, id)) throw new NotFoundError("Admission not found");
      throw new ConflictError("Only approved applications that have not been enrolled can be enrolled.");
    }

    const admission = await admissions.findForEnrollment(tx, schoolId, id);
    const section = await admissions.findEnrollmentSection(
      tx, schoolId, sectionId, admission.applyingForGradeId, admission.academicYearId,
    );
    if (!section) throw new BusinessRuleError("Section does not belong to the applying grade and academic year");

    const student = await admissions.createStudent(tx, {
      feeStarts: { create: { academicYearId: admission.academicYearId, month } },
      photo: admission.pendingPhoto?.photo,
      name: admission.studentName, nameNp: admission.studentNameNp, dateOfBirth: admission.dateOfBirth,
      gender: admission.gender, fatherName: admission.fatherName, motherName: admission.motherName,
      guardianName: admission.guardianName, guardianPhone: admission.guardianPhone, address: admission.address,
      ...profileFieldsFrom(admission),
      sectionId, isActive: true, status: "ACTIVE",
    });
    await tx.admission.update({ where: { id: admission.id }, data: { studentId: student.id } });
    await admissions.recordFeeStart(tx, {
      userId, action: "FEE_START_SET", entity: "Student", entityId: student.id,
      detail: { academicYearId: admission.academicYearId, admissionId: admission.id, month: nepaliMonths[month - 1] },
    });
    // Move the pointer inside the same transaction without changing the stored image.
    if (admission.pendingPhoto) await admissions.detachPhoto(tx, admission.id);
    return { admission, section, student };
  });

  return {
    message: `${admission.studentName} enrolled in ${admission.applyingForGrade.name} Section ${section.name}`,
    studentId: student.id,
    feeStartMonth: nepaliMonths[month - 1],
  };
}

export async function remove(schoolId: string, id: string) {
  const admission = await admissions.find(schoolId, id);
  if (admission.status === "ENROLLED") throw new BusinessRuleError("Cannot delete an enrolled admission");

  const deleted = await admissions.remove(schoolId, id);
  if (deleted.pendingPhoto) await deleteStudentPhoto(deleted.pendingPhoto.photo, schoolId);
}
