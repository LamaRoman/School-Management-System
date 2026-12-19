import { z } from "zod";

export const createSubjectSchema = z.object({
  name: z.string().min(1),
  nameNp: z.string().optional(),
  // Every subject is theory-first: practical is an optional component added on
  // top of theory, never a subject on its own. A practical-only subject
  // (fullTheoryMarks = 0) is not a thing in our report cards, so reject it at
  // the boundary rather than letting the templates render a meaningless
  // theory grade for it.
  fullTheoryMarks: z.number().int().min(1),
  fullPracticalMarks: z.number().int().min(0).default(0),
  // Weights the subject's grade point in the report card's GPA.
  creditHour: z.number().int().min(1).default(4),
  isOptional: z.boolean().default(false),
  displayOrder: z.number().int().default(0),
  gradeId: z.string().min(1),
});

export const updateSubjectSchema = createSubjectSchema.partial();

export const bulkCreateSubjectsSchema = z.object({
  gradeId: createSubjectSchema.shape.gradeId,
  subjects: z.array(createSubjectSchema.omit({ gradeId: true })),
});

// Preserve the existing empty-filter and Express query coercion behavior.
export const subjectQuerySchema = z.object({
  gradeId: z.preprocess(value => value ? String(value) : undefined, z.string().optional()),
});

export type CreateSubject = z.infer<typeof createSubjectSchema>;
export type UpdateSubject = z.infer<typeof updateSubjectSchema>;
export type BulkCreateSubjects = z.infer<typeof bulkCreateSubjectsSchema>;
