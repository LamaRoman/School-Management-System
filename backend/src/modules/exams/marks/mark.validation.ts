import { z } from "zod";

export const saveSchema = z.object({
  subjectId: z.string().min(1),
  examTypeId: z.string().min(1),
  academicYearId: z.string().min(1),
  marks: z.array(
    z.object({
      studentId: z.string().min(1),
      theoryMarks: z.number().min(0).nullable().optional(),
      practicalMarks: z.number().min(0).nullable().optional(),
      isAbsent: z.boolean().default(false),
    })
  ).min(1).max(500),
});
