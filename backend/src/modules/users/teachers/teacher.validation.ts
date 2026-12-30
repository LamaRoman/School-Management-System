import { z } from "zod";
import { emailField } from "../../../utils/email";

export const createTeacherSchema = z.object({
  name: z.string().min(1).max(200),
  nameNp: z.string().max(200).optional(),
  phone: z.string().max(30).optional(),
  email: emailField("Valid email required for teacher login"),
  // Older API clients can still provide a password.
  password: z.string().min(6, "Password must be at least 6 characters").max(72).optional(),
});

export const updateTeacherSchema = z.object({
  name: z.string().min(1).max(200).optional(),
  nameNp: z.string().max(200).nullable().optional(),
  phone: z.string().max(30).nullable().optional(),
  email: emailField().optional(),
  isActive: z.boolean().optional(),
});

export const resetTeacherPasswordSchema = z.object({
  newPassword: z.string().min(6).max(72),
  // Used only when provisioning a missing login.
  email: emailField().optional(),
});

export const permanentDeleteTeacherSchema = z.object({ confirm: z.unknown() }).catch({});
export const teacherSetupEmailSchema = z.object({ email: emailField().optional() });

export type CreateTeacher = z.infer<typeof createTeacherSchema>;
export type UpdateTeacher = z.infer<typeof updateTeacherSchema>;
export type ResetTeacherPassword = z.infer<typeof resetTeacherPasswordSchema>;
export type PermanentDeleteTeacher = z.infer<typeof permanentDeleteTeacherSchema>;
export type TeacherSetupEmail = z.infer<typeof teacherSetupEmailSchema>;
