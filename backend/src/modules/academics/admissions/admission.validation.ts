import { z } from "zod";
import { profileFieldSchemas } from "../../users/students/studentProfileFields";
import { nepaliMonths } from "../../fees/billing/feeObligations.service";

export const createAdmissionSchema = z.object({
  studentName: z.string().min(1).max(200),
  photo: z.string().optional(),
  studentNameNp: z.string().max(200).optional(),
  dateOfBirth: z.string().max(20).optional(),
  gender: z.string().max(20).optional(),
  fatherName: z.string().max(200).optional(),
  motherName: z.string().max(200).optional(),
  guardianName: z.string().max(200).optional(),
  guardianPhone: z.string().max(30).optional(),
  ...profileFieldSchemas,
  address: z.string().max(500).optional(),
  previousSchool: z.string().max(200).optional(),
  applyingForGradeId: z.string().min(1),
  academicYearId: z.string().min(1),
  appliedDate: z.string().min(1).max(20),
  remarks: z.string().max(1_000).optional(),
});

export type CreateAdmission = z.infer<typeof createAdmissionSchema>;

export const updateAdmissionSchema = z.object({
  studentName: z.string().min(1).max(200).optional(),
  studentNameNp: z.string().max(200).nullable().optional(),
  dateOfBirth: z.string().max(20).nullable().optional(),
  gender: z.string().max(20).nullable().optional(),
  fatherName: z.string().max(200).nullable().optional(),
  motherName: z.string().max(200).nullable().optional(),
  guardianName: z.string().max(200).nullable().optional(),
  guardianPhone: z.string().max(30).nullable().optional(),
  ...profileFieldSchemas,
  address: z.string().max(500).nullable().optional(),
  previousSchool: z.string().max(200).nullable().optional(),
  applyingForGradeId: z.string().optional(),
  remarks: z.string().max(1_000).nullable().optional(),
});

export type UpdateAdmission = z.infer<typeof updateAdmissionSchema>;

export const reviewAdmissionSchema = z.object({
  reviewedDate: z.string().min(1).max(20),
  remarks: z.string().max(1_000).optional(),
});

export type ReviewAdmission = z.infer<typeof reviewAdmissionSchema>;

export const enrollAdmissionSchema = z.object({
  sectionId: z.string().min(1),
  feeStartMonth: z.string().refine(value => nepaliMonths.includes(value), "Choose a valid fee start month.").optional(),
});

export type EnrollAdmission = z.infer<typeof enrollAdmissionSchema>;

const optionalQueryValue = z.preprocess(value => value ? String(value) : undefined, z.string().optional());

export const admissionQuerySchema = z.object({
  status: optionalQueryValue,
  academicYearId: optionalQueryValue,
  gradeId: optionalQueryValue,
});
export type AdmissionQuery = z.infer<typeof admissionQuerySchema>;
