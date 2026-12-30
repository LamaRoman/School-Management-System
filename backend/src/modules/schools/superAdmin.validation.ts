import { z } from "zod";
import { emailField } from "../../utils/email";

const adminPasswordField = z.string().min(6, "Admin password must be at least 6 characters").max(72)
  .refine(password => Buffer.byteLength(password, "utf8") <= 72, "Password exceeds 72 bytes");

export const createSchoolSchema = z.object({
  name: z.string().trim().min(1).max(200),
  nameNp: z.string().optional(),
  code: z.string().trim().min(2).max(6).toUpperCase().optional(),
  address: z.string().optional(),
  phone: z.string().optional(),
  email: z.string().email().or(z.literal("")).optional(),
  estdYear: z.string().optional(),
  motto: z.string().optional(),
  websiteUrl: z.string().url().or(z.literal("")).optional(),
  websiteRevalidateSecret: z.string().optional(),
  // Admin account to create with the school
  adminEmail: emailField("Valid admin email required"),
  adminPassword: adminPasswordField,
}).refine((data) => !data.websiteUrl || !!data.code, {
  // S6b — the public gallery/calendar routes accept a `code`-based identifier
  // precisely so a school's website never has to embed the internal cuid.
  // Requiring code *before* websiteUrl closes that gap at the source: a
  // school that's never taken a payment gets a code-based identity from day
  // one, so there's no receipt-prefix discontinuity to cause later either.
  message: "A school code is required before a website can be connected.",
  path: ["code"],
});

export const updateSchoolSchema = z.object({
  name: z.string().min(1).optional(),
  nameNp: z.string().optional(),
  address: z.string().optional(),
  phone: z.string().optional(),
  email: z.string().email().or(z.literal("")).optional(),
  estdYear: z.string().optional(),
  motto: z.string().optional(),
  code: z.preprocess(
    (value) => typeof value === "string" && !value.trim() ? undefined : value,
    z.string().trim().min(2).max(6).toUpperCase().optional(),
  ),
  isActive: z.never().optional(),
  websiteUrl: z.string().url().or(z.literal("")).optional(),
  websiteRevalidateSecret: z.string().or(z.literal("")).optional(),
});

export const addAdminSchema = z.object({
  email: emailField(),
  password: adminPasswordField,
});

export const resetAdminPasswordSchema = z.object({ password: adminPasswordField });
export const deleteSchoolSchema = z.object({ confirm: z.literal("delete school") });
export const cancelSchoolDeletionSchema = z.object({ confirm: z.literal("cancel deletion") }).strict();
export const deleteSchoolNowSchema = z.object({ confirm: z.literal("delete now") }).strict();
export const updateSchoolAccessSchema = z.object({ isActive: z.boolean() });

export type CreateSchool = z.infer<typeof createSchoolSchema>;
export type UpdateSchool = z.infer<typeof updateSchoolSchema>;
export type UpdateSchoolAccess = z.infer<typeof updateSchoolAccessSchema>;
export type AddSchoolAdmin = z.infer<typeof addAdminSchema>;
