import { z } from "zod";

import type { Request, Response } from "express";
import { sendSuccess } from "../../../shared/http/response";
import { getSchoolId } from "../../auth/auth";
import * as service from "./accountantReport.service";
import * as validation from "./accountantReport.validation";

export async function dashboardCollections(req: Request, res: Response) {
  sendSuccess(res, await service.dashboardCollections(getSchoolId(req)));
}

export async function dailyCashbook(req: Request, res: Response) {
  sendSuccess(res, await service.dailyCashbook(getSchoolId(req), validation.dailyCashbookQuery(req.query)));
}

export async function paymentHistory(req: Request, res: Response) {
  sendSuccess(res, await service.paymentHistory(getSchoolId(req), validation.paymentHistoryQuery(req.query)));
}

export async function defaulters(req: Request, res: Response) {
  sendSuccess(res, await service.defaulters(getSchoolId(req), validation.defaultersQuery(req.query)));
}

export async function discounts(req: Request, res: Response) {
  sendSuccess(res, await service.discounts(getSchoolId(req), validation.academicYearQuery(req.query)));
}

export async function monthlySummary(req: Request, res: Response) {
  sendSuccess(res, await service.monthlySummary(getSchoolId(req), validation.monthlySummaryQuery(req.query)));
}

export async function studentCount(req: Request, res: Response) {
  sendSuccess(res, await service.studentCount(getSchoolId(req), validation.academicYearQuery(req.query)));
}

export async function academicYearBackup(req: Request, res: Response) {
  const { yearBackup } = await import("./yearBackup.service");
  const yearId = z.string().min(1).max(100).parse(req.query.academicYearId);
  res.set("Cache-Control", "no-store");
  sendSuccess(res, await yearBackup(getSchoolId(req), yearId));
}
