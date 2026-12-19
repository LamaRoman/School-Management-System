import { z } from "zod";

export const saveAttendanceSchema = z.object({
  sectionId: z.string().min(1),
  date: z.string().min(1).max(20),
  academicYearId: z.string().min(1),
  records: z.array(
    z.object({
      studentId: z.string().min(1),
      status: z.enum(["PRESENT", "ABSENT"]),
      remarks: z.string().max(300).nullable().optional(),
    })
  ).max(500).default([]),
  // Students to put back to "nothing recorded" (grey). Only accepted on a closed day, where
  // a teacher may have marked someone by mistake and an absent/present row is a claim the
  // school never made. On an open day every student is implicitly present, so there is no
  // "unrecorded" state to return to.
  clearStudentIds: z.array(z.string().min(1)).max(500).default([]),
}).refine((b) => b.records.length + b.clearStudentIds.length > 0, {
  message: "Nothing to save",
});

const requiredQueryValue = z.preprocess(value => value ? String(value) : undefined, z.string());

export const rosterQuerySchema = z.object({
  sectionId: requiredQueryValue,
  date: requiredQueryValue,
  academicYearId: requiredQueryValue,
});
export const summaryQuerySchema = rosterQuerySchema.omit({ date: true });
export const studentQuerySchema = rosterQuerySchema.pick({ academicYearId: true });
export const closedDayQuerySchema = z.preprocess(value => String(value ?? ""), z.string());

export type SaveAttendance = z.infer<typeof saveAttendanceSchema>;
