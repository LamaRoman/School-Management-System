import { z } from "zod";

export const createHomeworkSchema = z.object({
  title: z.string().min(1).max(200),
  description: z.string().max(5_000).optional(),
  subjectId: z.string().min(1),
  sectionId: z.string().min(1),
  academicYearId: z.string().min(1),
  assignedDate: z.string().min(1).max(20),
  dueDate: z.string().max(20).optional(),
});

export const updateHomeworkSchema = z.object({
  title: z.string().min(1).max(200).optional(),
  description: z.string().max(5_000).nullable().optional(),
  assignedDate: z.string().max(20).optional(),
  dueDate: z.string().max(20).nullable().optional(),
  isActive: z.boolean().optional(),
});

const optionalQueryValue = z.preprocess(value => value ? String(value) : undefined, z.string().optional());

export const homeworkQuerySchema = z.object({
  sectionId: optionalQueryValue,
  subjectId: optionalQueryValue,
  academicYearId: optionalQueryValue,
});

export type CreateHomework = z.infer<typeof createHomeworkSchema>;
export type UpdateHomework = z.infer<typeof updateHomeworkSchema>;
export type HomeworkQuery = z.infer<typeof homeworkQuerySchema>;
