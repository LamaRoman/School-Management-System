import { z } from "zod";

export const createGradeSchema = z.object({
  name: z.string().min(1),
  displayOrder: z.number().int().min(0),
  academicYearId: z.string().min(1),
});

export const updateGradeSchema = createGradeSchema.partial();

// Preserve the existing empty-filter and Express query coercion behavior.
export const gradeQuerySchema = z.object({
  academicYearId: z.preprocess(value => value ? String(value) : undefined, z.string().optional()),
});

export type CreateGrade = z.infer<typeof createGradeSchema>;
export type UpdateGrade = z.infer<typeof updateGradeSchema>;
