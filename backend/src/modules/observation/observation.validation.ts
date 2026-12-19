import { z } from "zod";

export const createCategorySchema = z.object({
  name: z.string().min(1).max(200),
  nameNp: z.string().max(200).optional(),
  gradeId: z.string().min(1),
  displayOrder: z.number().int().default(0),
});

export const bulkCategoriesSchema = z.object({
  gradeId: z.string().min(1),
  categories: z.array(z.object({
    name: z.string().min(1).max(200),
    nameNp: z.string().max(200).optional(),
    displayOrder: z.number().int().default(0),
  })).min(1).max(50),
});

export const updateCategorySchema = z.object({
  name: z.string().min(1).max(200).optional(),
  nameNp: z.string().max(200).optional(),
  displayOrder: z.number().int().optional(),
  isActive: z.boolean().optional(),
});

export const saveResultsSchema = z.object({
  examTypeId: z.string().min(1),
  academicYearId: z.string().min(1),
  entries: z.array(z.object({
    studentId: z.string().min(1),
    categoryId: z.string().min(1),
    grade: z.string().min(1).max(10),
  })).min(1).max(1000),
});

const requiredQueryValue = z.preprocess(value => value ? String(value) : undefined, z.string());

export const categoriesQuerySchema = z.object({ gradeId: requiredQueryValue });
export const resultsQuerySchema = z.object({
  sectionId: requiredQueryValue,
  examTypeId: requiredQueryValue,
});

export type CreateCategory = z.infer<typeof createCategorySchema>;
export type BulkCategories = z.infer<typeof bulkCategoriesSchema>;
export type UpdateCategory = z.infer<typeof updateCategorySchema>;
export type SaveResults = z.infer<typeof saveResultsSchema>;
