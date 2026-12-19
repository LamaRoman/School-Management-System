import { z } from "zod";

export const eventTypes = ["EVENT", "HOLIDAY", "MEETING", "EXAM", "OTHER"] as const;
const date = z.string().regex(/^\d{4}\/\d{2}\/\d{2}$/, "date must be in YYYY/MM/DD (BS) format");
const endDate = z.string().regex(/^\d{4}\/\d{2}\/\d{2}$/, "endDate must be in YYYY/MM/DD (BS) format");
const eventFields = {
  title: z.string().min(1).max(200),
  date,
  type: z.enum(eventTypes),
};

export const createCalendarEventSchema = z.object({
  ...eventFields,
  description: z.string().max(2000).optional(),
  endDate: endDate.nullable().optional(),
  type: eventFields.type.default("EVENT"),
});
export const updateCalendarEventSchema = z.object({
  ...eventFields,
  description: z.string().max(2000).nullable(),
  endDate: endDate.nullable(),
}).partial();

export const createMasterEventSchema = z.object({
  ...eventFields,
  description: z.string().max(2000).optional(),
  type: eventFields.type.default("HOLIDAY"),
});
export const updateMasterEventSchema = z.object({
  ...eventFields,
  description: z.string().max(2000).nullable(),
}).partial();
export const importHolidaysSchema = z.object({ year: z.number().int().min(2070).max(2100) });

const optionalQuery = z.preprocess(value => value ? String(value) : undefined, z.string().optional());
export const eventQuerySchema = z.object({
  year: optionalQuery,
  from: optionalQuery,
  limit: z.preprocess(value => value ? Number(value) : undefined, z.number().optional().catch(0)),
});
export const masterEventQuerySchema = z.object({ year: optionalQuery });
export const viewYearSchema = z.preprocess(value => String(value ?? ""), z.string().regex(/^\d{4}$/));

export type CreateCalendarEvent = z.infer<typeof createCalendarEventSchema>;
export type UpdateCalendarEvent = z.infer<typeof updateCalendarEventSchema>;
export type CreateMasterEvent = z.infer<typeof createMasterEventSchema>;
export type UpdateMasterEvent = z.infer<typeof updateMasterEventSchema>;
export type EventQuery = z.infer<typeof eventQuerySchema>;
export type ImportHolidays = z.infer<typeof importHolidaysSchema>;
