import { z } from "zod";

export const saveSchema = z.object({
  gradeId: z.string().min(1),
  policies: z.array(
    z.object({
      examTypeId: z.string().min(1),
      weightagePercent: z.number().min(0).max(100),
    })
  ).min(1).max(20),
});
