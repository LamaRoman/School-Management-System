import { z } from "zod";
import { emailField } from "../../utils/email";

const MAX_PASSWORD = 72;

export const loginSchema = z.object({
  email: emailField(),
  password: z.string().min(1, "Password is required").max(MAX_PASSWORD),
});

export const refreshTokenSchema = z.string().min(1);

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1).max(MAX_PASSWORD),
  newPassword: z.string().min(6, "Password must be at least 6 characters").max(MAX_PASSWORD),
});

export const forgotStaffPasswordSchema = z.object({ email: emailField() });
export const activateStaffEmailSchema = z.object({
  token: z.string().regex(/^[A-Za-z0-9_-]{43}$/, "Invalid link"),
});
export const staffPasswordSchema = z.string().min(8, "Use at least 8 characters").max(MAX_PASSWORD)
  .refine(password => Buffer.byteLength(password, "utf8") <= MAX_PASSWORD, "Password exceeds 72 bytes");
export const resetStaffPasswordSchema = activateStaffEmailSchema.extend({ password: staffPasswordSchema });

export type LoginInput = z.infer<typeof loginSchema>;
export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;
