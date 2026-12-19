import { z } from "zod";

export const createRoomSchema = z.object({
  name: z.string().min(1),
  capacity: z.number().int().min(1),
  displayOrder: z.number().int().default(0),
});

export const updateRoomSchema = z.object({
  name: z.string().min(1).optional(),
  capacity: z.number().int().min(1).optional(),
  displayOrder: z.number().int().optional(),
  isActive: z.boolean().optional(),
});

export const generateSchema = z.object({
  examTypeId: z.string().min(1),
  academicYearId: z.string().min(1),
  gradeIds: z.array(z.string().min(1)).min(1),
  method: z.enum(["alternating", "sequential", "random"]),
});
