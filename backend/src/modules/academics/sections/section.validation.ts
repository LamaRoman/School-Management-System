import { z } from "zod";

export const createSectionSchema = z.object({
  name: z.string().min(1),
  gradeId: z.string().min(1),
});

export const updateSectionSchema = createSectionSchema.partial();

// Preserve the existing empty-filter and Express query coercion behavior.
export const sectionQuerySchema = z.object({
  gradeId: z.preprocess(value => value ? String(value) : undefined, z.string().optional()),
});

export type CreateSection = z.infer<typeof createSectionSchema>;
export type UpdateSection = z.infer<typeof updateSectionSchema>;
