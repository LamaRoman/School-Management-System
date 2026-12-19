import type { Request,Response } from "express";
import { sendSuccess } from "../../../shared/http/response";
import { getSchoolId } from "../../auth/auth";
import * as service from "./resultStatusWorkflow.service";
import * as validation from "./resultStatus.validation";

export async function sectionStatus(req: Request, res: Response) {
  sendSuccess(res, await service.sectionStatus(getSchoolId(req), req.user!, { sectionId: req.params.sectionId, examTypeId: req.params.examTypeId }));
}

export async function overview(req: Request, res: Response) {
  sendSuccess(res, await service.overview(getSchoolId(req), validation.overviewSchema.parse(req.query)));
}

export async function markReady(req: Request, res: Response) {
  sendSuccess(res, await service.markReady(getSchoolId(req), req.user!, req.body));
}

export async function reopen(req: Request, res: Response) {
  sendSuccess(res, await service.reopen(getSchoolId(req), req.user!, req.body));
}

export async function saveAttendance(req: Request, res: Response) {
  sendSuccess(res, await service.saveAttendance(getSchoolId(req), req.user!, req.body));
}
