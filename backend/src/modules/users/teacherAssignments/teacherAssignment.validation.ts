import { z } from "zod";

export const createTeacherAssignmentSchema = z.object({
  teacherId: z.string().min(1),
  sectionId: z.string().min(1),
  subjectId: z.string().nullable().optional(),
  subjectIds: z.array(z.string().min(1)).max(50).refine(ids => new Set(ids).size === ids.length, "Select each subject only once").optional(),
  isClassTeacher: z.boolean().default(false),
  isTemporary: z.boolean().default(false),
  expiresAt: z.string().nullable().optional(),
}).superRefine((input, ctx) => {
  if (input.subjectIds !== undefined && (!input.isClassTeacher || input.subjectId != null)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["subjectIds"], message: "Subject selections are only available for a class teacher assignment without a single subjectId" });
  }
});

// A distinct endpoint prevents an older server silently ignoring subjectIds.
export const createClassWithSubjectsSchema = createTeacherAssignmentSchema.superRefine((input, ctx) => {
  if (!input.isClassTeacher || !input.subjectIds?.length) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["subjectIds"], message: "Choose at least one subject with the class teacher assignment" });
  }
});

// Explicit subject-only bulk endpoint; it cannot grant class teacher access.
export const createSubjectAssignmentsSchema = z.object({
  teacherId: z.string().min(1),
  sectionId: z.string().min(1),
  subjectId: z.null().optional(),
  subjectIds: z.array(z.string().min(1)).min(1).max(50).refine(ids => new Set(ids).size === ids.length, "Select each subject only once"),
  isClassTeacher: z.literal(false),
  isTemporary: z.boolean().default(false),
  expiresAt: z.string().nullable().optional(),
}).strict();
export type CreateSubjectAssignments = z.infer<typeof createSubjectAssignmentsSchema>;

const optionalQueryValue = z.preprocess(value => value ? String(value) : undefined, z.string().optional());

export const teacherAssignmentQuerySchema = z.object({
  sectionId: optionalQueryValue,
  teacherId: optionalQueryValue,
  gradeId: optionalQueryValue,
});

export type CreateTeacherAssignment = z.infer<typeof createTeacherAssignmentSchema>;
export type TeacherAssignmentQuery = z.infer<typeof teacherAssignmentQuerySchema>;
