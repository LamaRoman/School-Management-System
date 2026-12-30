import type { Request, Response } from "express";
import { sendSuccess } from "../../shared/http/response";
import { getSchoolId } from "../auth/auth";
import * as service from "./analytics.service";
import * as validation from "./analytics.validation";

export async function setupProgress(req: Request, res: Response) {
  sendSuccess(res, await service.setupProgress(getSchoolId(req)));
}

export async function dashboard(req: Request, res: Response) {
  const result = await service.dashboard(getSchoolId(req), validation.dashboardQuery(req.query));
  const access = req.user?.subscriptionAccess;
  if (result && access && !access.features.includes('ANALYTICS') && !access.readableFeatures.includes('ANALYTICS')) {
    return sendSuccess(res, { ...result, classAverages: [], termComparison: [], attendanceOverview: { overallRate: result.summary.overallAttendanceRate, gradeWise: [] } });
  }
  sendSuccess(res, result);
}

export async function absentStudents(req: Request, res: Response) {
  sendSuccess(res, await service.absentStudents(getSchoolId(req), validation.absentStudentsQuery(req.query)));
}
