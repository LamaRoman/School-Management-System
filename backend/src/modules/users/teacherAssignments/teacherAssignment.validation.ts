import { z } from "zod";

export const createTeacherAssignmentSchema = z.object({
  teacherId: z.string().min(1),
  sectionId: z.string().min(1),
  subjectId: z.string().nullable().optional(),
  isClassTeacher: z.boolean().default(false),
  isTemporary: z.boolean().default(false),
  expiresAt: z.string().nullable().optional(),
});

const optionalQueryValue = z.preprocess(value => value ? String(value) : undefined, z.string().optional());

export const teacherAssignmentQuerySchema = z.object({
  sectionId: optionalQueryValue,
  teacherId: optionalQueryValue,
  gradeId: optionalQueryValue,
});

export type CreateTeacherAssignment = z.infer<typeof createTeacherAssignmentSchema>;
export type TeacherAssignmentQuery = z.infer<typeof teacherAssignmentQuerySchema>;
