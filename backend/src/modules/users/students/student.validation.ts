import { z } from "zod";
import { profileFieldSchemas } from "./studentProfileFields";

export const createStudentSchema = z.object({
  name: z.string().min(1),
  nameNp: z.string().optional(),
  dateOfBirth: z.string().optional(),
  rollNo: z.number().int().optional().nullable(),
  symbolNumber: z.string().optional(),
  gender: z.string().optional(),
  fatherName: z.string().optional(),
  motherName: z.string().optional(),
  guardianName: z.string().optional(),
  guardianPhone: z.string().optional(),
  ...profileFieldSchemas,
  address: z.string().optional(),
  photo: z.string().optional(),
  sectionId: z.string().min(1),
  isActive: z.boolean().default(true),
});

export const updateStudentSchema = createStudentSchema.partial();
export const optionalSubjectsSchema = z.object({ subjectIds: z.array(z.string().min(1)).max(50) });
export const bulkStudentsSchema = z.object({
  sectionId: z.string().min(1),
  students: z.array(createStudentSchema.omit({ sectionId: true })),
});
export const assignRollsSchema = z.object({
  sectionId: z.string().min(1),
  assignments: z.array(z.object({
    studentId: z.string().min(1),
    rollNo: z.number().int().min(1),
  })),
});

const optionalQueryValue = z.preprocess(value => value ? String(value) : undefined, z.string().optional());

export const studentQuerySchema = z.object({
  sectionId: optionalQueryValue,
  gradeId: optionalQueryValue,
  search: optionalQueryValue,
  subjectId: optionalQueryValue,
  page: z.preprocess(value => Math.max(1, parseInt(String(value || "1"), 10) || 1), z.number()),
  limit: z.preprocess(value => Math.min(1000, Math.max(1, parseInt(String(value || "1000"), 10) || 1000)), z.number()),
  status: z.preprocess(value => value === "deactivated", z.boolean()),
});

export const permanentDeleteSchema = z.preprocess(
  body => ({ confirm: typeof body?.["confirm"] === "string" ? body["confirm"] : "", reason: typeof body?.["reason"] === "string" ? body["reason"] : "", legacyAdmissionIds: body?.["legacyAdmissionIds"] ?? [] }),
  z.object({ confirm: z.string().min(1).max(500), reason: z.string().trim().min(1).max(500), legacyAdmissionIds:z.array(z.string().min(1)).max(100) }),
);

export type StudentQuery = z.infer<typeof studentQuerySchema>;
export type CreateStudent = z.infer<typeof createStudentSchema>;
export type UpdateStudent = z.infer<typeof updateStudentSchema>;
export type BulkStudents = z.infer<typeof bulkStudentsSchema>;
export type AssignRolls = z.infer<typeof assignRollsSchema>;
export type OptionalSubjects = z.infer<typeof optionalSubjectsSchema>;
export type PermanentDelete = z.infer<typeof permanentDeleteSchema>;
