import type { Request, Response } from "express";
import { BusinessRuleError } from "../../errors/BusinessRuleError";
import { sendSuccess } from "../../shared/http/response";
import { getSchoolId } from "../auth/auth";
import { getDayStatus } from "../calendar/schoolDay.service";
import * as attendance from "./dailyAttendance.service";
import { closedDayQuerySchema, rosterQuerySchema, studentQuerySchema, summaryQuerySchema, type SaveAttendance } from "./dailyAttendance.validation";

export async function list(req: Request, res: Response) {
  const schoolId = getSchoolId(req);
  const query = rosterQuerySchema.safeParse(req.query);
  if (!query.success) throw new BusinessRuleError("sectionId, date, and academicYearId are required");
  const { sectionId, date, academicYearId } = query.data;
  sendSuccess(res, await attendance.list(schoolId, sectionId, date, academicYearId));
}

export async function day(req: Request, res: Response) {
  const date = closedDayQuerySchema.parse(req.query.date);
  sendSuccess(res, await getDayStatus(getSchoolId(req), date));
}

export async function save(req: Request<{}, unknown, SaveAttendance>, res: Response) {
  const saved = await attendance.save(getSchoolId(req), req.user!, req.body);
  sendSuccess(res, { saved, message: "Attendance saved" });
}

export async function summary(req: Request, res: Response) {
  const schoolId = getSchoolId(req);
  const query = summaryQuerySchema.safeParse(req.query);
  if (!query.success) throw new BusinessRuleError("sectionId and academicYearId are required");
  sendSuccess(res, await attendance.summary(schoolId, query.data.sectionId, query.data.academicYearId));
}

export async function studentMonths(req: Request, res: Response) {
  const schoolId = getSchoolId(req);
  const query = studentQuerySchema.safeParse(req.query);
  if (!query.success) throw new BusinessRuleError("academicYearId is required");
  sendSuccess(res, await attendance.studentMonths(schoolId, req.params.studentId, query.data.academicYearId));
}
