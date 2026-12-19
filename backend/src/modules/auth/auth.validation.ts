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

export type LoginInput = z.infer<typeof loginSchema>;
export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;
