import { z } from "zod";

export const transferStudentSchema = z.object({
  studentId: z.string().min(1),
  newSectionId: z.string().min(1),
  rollNo: z.number().int().min(1).max(2147483647).optional(),
});

export const transferRollsSchema = transferStudentSchema.pick({ studentId: true, newSectionId: true });
export type TransferStudent = z.infer<typeof transferStudentSchema>;

export const copyStructureSchema = z.object({
  sourceYearId: z.string().min(1),
  targetYearId: z.string().min(1),
});

export type CopyStructure = z.infer<typeof copyStructureSchema>;

export const promoteStudentsSchema = z.object({
  sourceYearId: z.string().min(1),
  targetYearId: z.string().min(1),
  sourceGradeId: z.string().min(1),
  promotions: z.array(z.object({
    studentId: z.string().min(1),
    action: z.enum(["PROMOTE", "RETAIN", "GRADUATE"]),
    targetSectionId: z.string().optional(), // for promoted students
  })),
});

export type PromoteStudents = z.infer<typeof promoteStudentsSchema>;

const requiredQueryValue = z.preprocess(value => value ? String(value) : undefined, z.string());

export const promotionQuerySchema = z.object({
  sourceYearId: requiredQueryValue,
  gradeId: requiredQueryValue,
});
export type PromotionQuery = z.infer<typeof promotionQuerySchema>;
