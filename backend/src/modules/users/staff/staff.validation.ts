import { z } from "zod";
import { emailField } from "../../../utils/email";

export const createStaffSchema = z.object({
  email: emailField(),
  // Older API clients can still provide a password.
  password: z.string().min(6, "Password must be at least 6 characters").max(72).optional(),
});

export const resetStaffPasswordSchema = z.object({
  password: z.string().min(6).max(72),
});

export type CreateStaff = z.infer<typeof createStaffSchema>;
export type ResetStaffPassword = z.infer<typeof resetStaffPasswordSchema>;
