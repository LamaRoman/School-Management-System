import type { Request, Response } from "express";
import { sendSuccess } from "../../shared/http/response";
import { getSchoolId } from "../auth/auth";
import * as service from "./analytics.service";
import * as validation from "./analytics.validation";

export async function setupProgress(req: Request, res: Response) {
  sendSuccess(res, await service.setupProgress(getSchoolId(req)));
}

export async function dashboard(req: Request, res: Response) {
  sendSuccess(res, await service.dashboard(getSchoolId(req), validation.dashboardQuery(req.query)));
}

export async function absentStudents(req: Request, res: Response) {
  sendSuccess(res, await service.absentStudents(getSchoolId(req), validation.absentStudentsQuery(req.query)));
}
