import { z } from "zod";

export const createAcademicYearSchema = z.object({
  yearBS: z.string().min(4, "Year must be like 2081"),
  startDate: z.string().optional(),
  endDate: z.string().optional(),
  isActive: z.boolean().optional(),
});

export const updateAcademicYearSchema = createAcademicYearSchema.partial();

export type CreateAcademicYear = z.infer<typeof createAcademicYearSchema>;
export type UpdateAcademicYear = z.infer<typeof updateAcademicYearSchema>;
