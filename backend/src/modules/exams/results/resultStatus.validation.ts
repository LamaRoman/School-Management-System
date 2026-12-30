import { z } from "zod";

export const overviewSchema = z.object({
  academicYearId: z.string().min(1),
  examTypeId: z.string().min(1),
});

export const markReadySchema = z.object({
  sectionId: z.string().min(1),
  examTypeId: z.string().min(1),
});

export const reopenSchema = z.object({
  sectionId: z.string().min(1),
  examTypeId: z.string().min(1),
});

export const saveAttendanceSchema = z.object({
  sectionId: z.string().min(1),
  examTypeId: z.string().min(1),
  startDate: z.string().regex(/^\d{4}\/\d{2}\/\d{2}$/).optional(),
  endDate: z.string().regex(/^\d{4}\/\d{2}\/\d{2}$/).optional(),
  expectedSavedAt: z.string().datetime().optional(),
});
