import { z } from "zod";

export const examTypeSchema = z.object({
  name: z.string().min(1),
  isFinal: z.boolean().default(false),
  displayOrder: z.number().int().default(0),
  academicYearId: z.string().min(1),
  paperSize: z.enum(["A4", "A5"]).default("A5"),
});

export const updateSchema = examTypeSchema.partial();
