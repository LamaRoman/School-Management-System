import { z } from "zod";

export const listReprintStudentsSchema = z.object({
  gradeId: z.string().min(1),
  sectionId: z.string().min(1).optional(),
});
