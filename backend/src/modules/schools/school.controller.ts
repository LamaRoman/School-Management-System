import type { NextFunction, Request, Response } from "express";
import { BusinessRuleError } from "../../errors/BusinessRuleError";
import { sendSuccess } from "../../shared/http/response";
import { getSchoolId } from "../auth/auth";
import { removeSchoolLogo, replaceSchoolLogo } from "./schoolLogo.service";
import * as schools from "./school.service";
import type { SchoolProfile, SchoolWeek } from "./school.validation";

export function requireSchoolContext(req: Request, _res: Response, next: NextFunction) {
  getSchoolId(req);
  next();
}

export async function get(req: Request, res: Response) {
  res.set("Cache-Control", "private, no-store");
  sendSuccess(res, await schools.getProfile(getSchoolId(req)));
}

export async function update(req: Request<{}, unknown, SchoolProfile>, res: Response) {
  res.set("Cache-Control", "private, no-store");
  sendSuccess(res, await schools.updateProfile(getSchoolId(req), req.body));
}

export async function updateWeek(req: Request<{}, unknown, SchoolWeek>, res: Response) {
  sendSuccess(res, await schools.updateWeek(getSchoolId(req), req.body));
}

export async function uploadLogo(req: Request, res: Response) {
  res.set("Cache-Control", "private, no-store");
  const schoolId = getSchoolId(req);
  if (!req.file) throw new BusinessRuleError("No file uploaded");
  sendSuccess(res, await replaceSchoolLogo(schoolId, req.file));
}

export async function removeLogo(req: Request, res: Response) {
  await removeSchoolLogo(getSchoolId(req));
  sendSuccess(res, { message: "Logo removed" });
}
