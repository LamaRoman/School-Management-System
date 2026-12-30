import { z } from "zod";

export const updateSchema = z.object({
  design: z.enum(["MODERN_ACADEMIC", "REFINED_CLASSIC"]).optional(),
  showTheoryPrac: z.boolean().optional(),
  showGrade: z.boolean().optional(),
  showGpa: z.boolean().optional(),
  showAttendance: z.boolean().optional(),
  showAnnualAttendance: z.boolean().optional(),
  showPromotion: z.boolean().optional(),
  showNepaliName: z.boolean().optional(),
  logoPosition: z.enum(["left", "center", "center-inline", "right"]).optional(),
  logoSize: z.enum(["small", "medium", "large"]).optional(),
});
