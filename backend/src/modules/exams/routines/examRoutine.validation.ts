import { z } from "zod";

export const createSchema = z.object({
  examTypeId: z.string().min(1),
  gradeId: z.string().min(1),
  subjectId: z.string().min(1),
  examDate: z.string().min(1),
  dayName: z.string().optional(),
  startTime: z.string().optional(),
  endTime: z.string().optional(),
});

export const createBulkSchema = z.object({
  examTypeId: z.string().min(1),
  gradeId: z.string().min(1),
  entries: z.array(z.object({
    subjectId: z.string().min(1),
    examDate: z.string().min(1).max(20),
    dayName: z.string().max(20).optional(),
    startTime: z.string().max(20).optional(),
    endTime: z.string().max(20).optional(),
  })).min(1).max(100),
});

export const updateSchema = z.object({
  examDate: z.string().optional(),
  dayName: z.string().optional(),
  startTime: z.string().optional(),
  endTime: z.string().optional(),
});

export const copySchema = z.object({
  examTypeId: z.string().min(1),
  sourceGradeId: z.string().min(1),
  targetGradeId: z.string().min(1),
});
