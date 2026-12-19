import { z } from "zod";

const noticeAudiences = z.enum(["ALL", "TEACHERS"]);

export const createNoticeSchema = z.object({
  title: z.string().min(1).max(200),
  content: z.string().min(1).max(10_000),
  type: z.enum(["GENERAL", "EXAM", "EVENT", "HOLIDAY", "FEE"]).default("GENERAL"),
  priority: z.enum(["NORMAL", "IMPORTANT", "URGENT"]).default("NORMAL"),
  targetAudience: noticeAudiences.default("ALL"),
  gradeId: z.string().optional(),
  publishDate: z.string().min(1).max(20),
  expiryDate: z.string().max(20).optional(),
  isPublished: z.boolean().default(true),
  isPinned: z.boolean().default(false),
});

export const updateNoticeSchema = z.object({
  title: z.string().min(1).max(200).optional(),
  content: z.string().min(1).max(10_000).optional(),
  type: z.enum(["GENERAL", "EXAM", "EVENT", "HOLIDAY", "FEE"]).optional(),
  priority: z.enum(["NORMAL", "IMPORTANT", "URGENT"]).optional(),
  targetAudience: noticeAudiences.optional(),
  gradeId: z.string().nullable().optional(),
  publishDate: z.string().max(20).optional(),
  expiryDate: z.string().max(20).nullable().optional(),
  isPublished: z.boolean().optional(),
  isPinned: z.boolean().optional(),
});

const optionalQuery = z.preprocess(value => value ? String(value) : undefined, z.string().optional());
export const noticeQuerySchema = z.object({ type: optionalQuery, audience: optionalQuery, gradeId: optionalQuery });

export type CreateNotice = z.infer<typeof createNoticeSchema>;
export type UpdateNotice = z.infer<typeof updateNoticeSchema>;
export type NoticeQuery = z.infer<typeof noticeQuerySchema>;
