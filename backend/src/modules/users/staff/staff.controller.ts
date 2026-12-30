import type { NextFunction, Request, Response } from "express";
import { sendSuccess } from "../../../shared/http/response";
import { getSchoolId } from "../../auth/auth";
import * as staff from "./staff.service";
import type { CreateStaff, ResetStaffPassword } from "./staff.validation";

export function requireSchoolContext(req: Request, _res: Response, next: NextFunction) {
  getSchoolId(req);
  next();
}

export async function list(req: Request, res: Response) {
  sendSuccess(res, await staff.list(getSchoolId(req)));
}

export async function create(req: Request<{}, unknown, CreateStaff>, res: Response) {
  sendSuccess(res, await staff.create(getSchoolId(req), req.body), 201);
}

export async function toggle(req: Request, res: Response) {
  sendSuccess(res, await staff.toggle(getSchoolId(req), req.params.id));
}

export async function resetPassword(req: Request<{ id: string }, unknown, ResetStaffPassword>, res: Response) {
  await staff.resetPassword(getSchoolId(req), req.params.id, req.body.password);
  sendSuccess(res, { message: "Password reset successfully" });
}

export async function resendSetupEmail(req: Request<{ id: string }>, res: Response) {
  await staff.resendSetupEmail(getSchoolId(req), req.params.id);
  sendSuccess(res, { setupEmailSent: true });
}
