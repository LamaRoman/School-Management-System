import { randomUUID } from "node:crypto";
import { validateStudentPhoto, uploadStudentPhoto, deleteStudentPhoto } from "../upload/upload.service";
import { nepaliMonths } from "../fees/feeObligations.service";
import { todayInNepalBS } from "../fees/feeReceiptDate.service";
import { Router } from "express";
import { z } from "zod";
import prisma from "../../utils/prisma";
import { authenticate, authorize, getSchoolId } from "../auth/auth";
import { verifyAcademicYear, verifyGrade, verifySection } from "../schools/schoolScope";
import { AppError } from "../../errors/errorHandler";

const router = Router();

const ADMIN_OR_ACCOUNTANT = authorize("ADMIN", "ACCOUNTANT");

// Schema reference:
//   Admission { id, studentName, studentNameNp?, dateOfBirth?, gender?, fatherName?, motherName?,
//     guardianName?, guardianPhone?, address?, previousSchool?, applyingForGradeId, academicYearId,
//     status (PENDING/APPROVED/REJECTED/ENROLLED), remarks?, appliedDate, reviewedById?, reviewedDate? }
//   Relations: applyingForGrade -> Grade, academicYear -> AcademicYear, reviewedBy -> User?

// GET /api/admissions?status=xxx&academicYearId=xxx&gradeId=xxx
router.get("/", authenticate, ADMIN_OR_ACCOUNTANT, async (req, res) => {
  const schoolId = getSchoolId(req);
  const { status, academicYearId, gradeId } = req.query;
  const where: any = { academicYear: { schoolId } };
  if (status) where.status = String(status);
  if (academicYearId) where.academicYearId = String(academicYearId);
  if (gradeId) where.applyingForGradeId = String(gradeId);

  const admissions = await prisma.admission.findMany({
    where,
    include: {
      applyingForGrade: { select: { id: true, name: true } },
      academicYear: { select: { id: true, yearBS: true } },
      reviewedBy: { select: { id: true, email: true } },
    },
    orderBy: { createdAt: "desc" },
  });

  res.json({ data: admissions });
});

// GET /api/admissions/:id
router.get("/:id", authenticate, ADMIN_OR_ACCOUNTANT, async (req, res) => {
  const schoolId = getSchoolId(req);
  const admission = await prisma.admission.findFirstOrThrow({
    where: { id: req.params.id, academicYear: { schoolId } },
    include: {
      applyingForGrade: { select: { id: true, name: true } },
      academicYear: { select: { id: true, yearBS: true } },
      reviewedBy: { select: { id: true, email: true } },
    },
  });
  res.json({ data: admission });
});

// POST /api/admissions — create new admission application
router.post("/", authenticate, ADMIN_OR_ACCOUNTANT, async (req, res) => {
  const schema = z.object({
    studentName: z.string().min(1).max(200),
    photo: z.string().optional(),
    studentNameNp: z.string().max(200).optional(),
    dateOfBirth: z.string().max(20).optional(),
    gender: z.string().max(20).optional(),
    fatherName: z.string().max(200).optional(),
    motherName: z.string().max(200).optional(),
    guardianName: z.string().max(200).optional(),
    guardianPhone: z.string().max(30).optional(),
    address: z.string().max(500).optional(),
    previousSchool: z.string().max(200).optional(),
    applyingForGradeId: z.string().min(1),
    academicYearId: z.string().min(1),
    appliedDate: z.string().min(1).max(20),
    remarks: z.string().max(1_000).optional(),
  });

  const data = schema.parse(req.body);
  const schoolId = getSchoolId(req);
  const grade = await verifyGrade(data.applyingForGradeId, schoolId);
  await verifyAcademicYear(data.academicYearId, schoolId);
  if (grade.academicYearId !== data.academicYearId) throw new AppError("Choose a grade from the application's academic year");

  if (data.photo) await validateStudentPhoto(data.photo);
  const upload = data.photo ? await uploadStudentPhoto(data.photo, schoolId, randomUUID()) : undefined;
  const admission = await prisma.admission.create({
    data: {
      pendingPhoto: upload ? { create: { photo: upload.url } } : undefined,
      studentName: data.studentName,
      studentNameNp: data.studentNameNp || null,
      dateOfBirth: data.dateOfBirth || null,
      gender: data.gender || null,
      fatherName: data.fatherName || null,
      motherName: data.motherName || null,
      guardianName: data.guardianName || null,
      guardianPhone: data.guardianPhone || null,
      address: data.address || null,
      previousSchool: data.previousSchool || null,
      applyingForGradeId: data.applyingForGradeId,
      academicYearId: data.academicYearId,
      appliedDate: data.appliedDate,
      remarks: data.remarks || null,
      status: "PENDING",
    },
    include: {
      applyingForGrade: { select: { id: true, name: true } },
    },
  }).catch(async error => {
    if (upload) await deleteStudentPhoto(upload.url);
    throw error;
  });

  res.status(201).json({ data: admission });
});

// PUT /api/admissions/:id — update admission details
router.put("/:id", authenticate, ADMIN_OR_ACCOUNTANT, async (req, res) => {
  const schoolId = getSchoolId(req);
  // Verify admission belongs to school
  await prisma.admission.findFirstOrThrow({ where: { id: req.params.id, academicYear: { schoolId } } });
  const schema = z.object({
    studentName: z.string().min(1).max(200).optional(),
    studentNameNp: z.string().max(200).nullable().optional(),
    dateOfBirth: z.string().max(20).nullable().optional(),
    gender: z.string().max(20).nullable().optional(),
    fatherName: z.string().max(200).nullable().optional(),
    motherName: z.string().max(200).nullable().optional(),
    guardianName: z.string().max(200).nullable().optional(),
    guardianPhone: z.string().max(30).nullable().optional(),
    address: z.string().max(500).nullable().optional(),
    previousSchool: z.string().max(200).nullable().optional(),
    applyingForGradeId: z.string().optional(),
    remarks: z.string().max(1_000).nullable().optional(),
  });

  const data = schema.parse(req.body);

  if (data.applyingForGradeId) {
    const grade = await verifyGrade(data.applyingForGradeId, schoolId);
    const admission = await prisma.admission.findUniqueOrThrow({ where: { id: req.params.id } });
    if (grade.academicYearId !== admission.academicYearId) throw new AppError("Choose a grade from the application's academic year");
  }

  const updated = await prisma.admission.update({
    where: { id: req.params.id, status: { not: "ENROLLED" } },
    data,
    include: {
      applyingForGrade: { select: { id: true, name: true } },
      reviewedBy: { select: { id: true, email: true } },
    },
  });

  res.json({ data: updated });
});

// POST /api/admissions/:id/approve — approve an admission
router.post("/:id/approve", authenticate, ADMIN_OR_ACCOUNTANT, async (req, res) => {
  const schoolId = getSchoolId(req);
  const schema = z.object({
    reviewedDate: z.string().min(1).max(20),
    remarks: z.string().max(1_000).optional(),
  });

  const { reviewedDate, remarks } = schema.parse(req.body);
  const user = req.user!;

  const admission = await prisma.admission.findFirstOrThrow({
    where: { id: req.params.id, academicYear: { schoolId } },
  });

  if (admission.status !== "PENDING") {
    throw new AppError(`Cannot approve — current status is ${admission.status}`);
  }

  const updated = await prisma.admission.update({
    where: { id: req.params.id, status: "PENDING" },
    data: {
      status: "APPROVED",
      reviewedById: user.userId,
      reviewedDate,
      remarks: remarks || admission.remarks,
    },
    include: {
      applyingForGrade: { select: { id: true, name: true } },
      reviewedBy: { select: { id: true, email: true } },
    },
  });

  res.json({ data: updated });
});

// POST /api/admissions/:id/reject — reject an admission
router.post("/:id/reject", authenticate, ADMIN_OR_ACCOUNTANT, async (req, res) => {
  const schoolId = getSchoolId(req);
  const schema = z.object({
    reviewedDate: z.string().min(1).max(20),
    remarks: z.string().max(1_000).optional(),
  });

  const { reviewedDate, remarks } = schema.parse(req.body);
  const user = req.user!;

  const admission = await prisma.admission.findFirstOrThrow({
    where: { id: req.params.id, academicYear: { schoolId } },
  });

  if (admission.status !== "PENDING") {
    throw new AppError(`Cannot reject — current status is ${admission.status}`);
  }

  const updated = await prisma.admission.update({
    where: { id: req.params.id, status: "PENDING" },
    data: {
      status: "REJECTED",
      reviewedById: user.userId,
      reviewedDate,
      remarks: remarks || admission.remarks,
    },
  });

  res.json({ data: updated });
});

// POST /api/admissions/:id/enroll — convert approved admission to student
router.post("/:id/enroll", authenticate, ADMIN_OR_ACCOUNTANT, async (req, res) => {
  const schoolId = getSchoolId(req);
  const schema = z.object({
    sectionId: z.string().min(1),
    feeStartMonth: z.string().refine(value => nepaliMonths.includes(value), "Choose a valid fee start month.").optional(),
  });

  const { sectionId, feeStartMonth } = schema.parse(req.body);
  const month = feeStartMonth ? nepaliMonths.indexOf(feeStartMonth) + 1 : Number(todayInNepalBS().split("/")[1]);
  await verifySection(sectionId, schoolId);

  const { admission, section, student } = await prisma.$transaction(async tx => {
    const claimed = await tx.admission.updateMany({
      where: { id: req.params.id, academicYear: { schoolId }, status: "APPROVED" },
      data: { status: "ENROLLED" },
    });
    if (!claimed.count) {
      const existing = await tx.admission.findFirst({
        where: { id: req.params.id, academicYear: { schoolId } }, select: { status: true },
      });
      if (!existing) throw new AppError("Admission not found", 404);
      throw new AppError("Only approved applications that have not been enrolled can be enrolled.", 409);
    }

    const admission = await tx.admission.findUniqueOrThrow({
      where: { id: req.params.id }, include: { applyingForGrade: true, pendingPhoto: true },
    });
    const section = await tx.section.findFirst({
      where: { id: sectionId, gradeId: admission.applyingForGradeId, grade: { academicYearId: admission.academicYearId } },
    });
    if (!section) throw new AppError("Section does not belong to the applying grade and academic year");

    const student = await tx.student.create({
      data: {
        feeStarts: { create: { academicYearId: admission.academicYearId, month } },
        photo: admission.pendingPhoto?.photo,
        name: admission.studentName, nameNp: admission.studentNameNp, dateOfBirth: admission.dateOfBirth,
        gender: admission.gender, fatherName: admission.fatherName, motherName: admission.motherName,
        guardianName: admission.guardianName, guardianPhone: admission.guardianPhone, address: admission.address,
        sectionId, isActive: true, status: "ACTIVE",
      },
    });
    await tx.auditLog.create({ data: {
      userId: req.user!.userId, action: "FEE_START_SET", entity: "Student", entityId: student.id,
      detail: { academicYearId: admission.academicYearId, admissionId: admission.id, month: nepaliMonths[month - 1] },
    } });
    // Move the pointer in the same transaction. Enrollment never re-uploads or deletes the image.
    if (admission.pendingPhoto) await tx.admissionPhoto.delete({ where: { admissionId: admission.id } });
    return { admission, section, student };
  });

  res.json({
    data: {
      message: `${admission.studentName} enrolled in ${admission.applyingForGrade.name} Section ${section.name}`,
      studentId: student.id, feeStartMonth: nepaliMonths[month - 1],
    },
  });
});

// DELETE /api/admissions/:id
router.delete("/:id", authenticate, ADMIN_OR_ACCOUNTANT, async (req, res) => {
  const schoolId = getSchoolId(req);
  const admission = await prisma.admission.findFirstOrThrow({
    where: { id: req.params.id, academicYear: { schoolId } },
  });

  if (admission.status === "ENROLLED") {
    throw new AppError("Cannot delete an enrolled admission");
  }

  const deleted = await prisma.admission.delete({
    where: { id: req.params.id, status: { not: "ENROLLED" } },
    select: { pendingPhoto: true },
  });
  if (deleted.pendingPhoto) await deleteStudentPhoto(deleted.pendingPhoto.photo);
  res.json({ data: { message: "Admission deleted" } });
});

export default router;