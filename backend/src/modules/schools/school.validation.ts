import { z } from "zod";
import { isAllowedWeeklyOff } from "../calendar/schoolDay.service";

const MAX_NAME = 200;
const MAX_ADDRESS = 500;
const MAX_PHONE = 30;
const MAX_MOTTO = 500;
const MAX_YEAR = 10;

/**
 * Accept only logo values our own upload pipeline can produce:
 *   - empty string (logo cleared)
 *   - data:image/... base64 URI (dev fallback from upload.service)
 *   - https URL on our own S3 bucket
 * Rejects arbitrary URLs that would trigger SSRF when Puppeteer fetches them
 * for PDF rendering (see pdf.service.ts isSafeLogoUrl).
 */
function logoIsAllowed(value: string): boolean {
  if (!value) return true;
  if (value.startsWith("data:image/")) return true;
  const bucket = process.env.AWS_S3_BUCKET;
  if (
    bucket &&
    value.startsWith("https://") &&
    value.includes(`${bucket}.s3.`) &&
    value.includes(".amazonaws.com/")
  ) return true;
  return false;
}

export const schoolSchema = z.object({
  name: z.string().min(1).max(MAX_NAME),
  nameNp: z.string().max(MAX_NAME).optional(),
  code: z.string().min(2).max(6).toUpperCase().optional(),
  address: z.string().max(MAX_ADDRESS).optional(),
  phone: z.string().max(MAX_PHONE).optional(),
  email: z.string().email().max(320).optional(),
  logo: z.string().max(2_000_000).refine(logoIsAllowed, {
    message: "Logo must be uploaded via POST /school/logo (S3 or data URI).",
  }).optional(),
  estdYear: z.string().max(MAX_YEAR).optional(),
  motto: z.string().max(MAX_MOTTO).optional(),
});

export const weekSchema = z.object({
  weeklyOffDays: z.array(z.number().int().min(0).max(6)).max(2).refine(isAllowedWeeklyOff, {
    message: "Choose Saturday only, or Saturday and Sunday.",
  }),
});

export type SchoolProfile = z.infer<typeof schoolSchema>;
export type SchoolWeek = z.infer<typeof weekSchema>;
