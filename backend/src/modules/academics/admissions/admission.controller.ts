import type { NextFunction, Request, Response } from "express";
import { sendSuccess } from "../../../shared/http/response";
import { getSchoolId } from "../../auth/auth";
import * as admissions from "./admission.service";
import {
  admissionQuerySchema, type CreateAdmission, type EnrollAdmission, type ReviewAdmission, type UpdateAdmission,
} from "./admission.validation";

type AdmissionRequest<Body> = Request<{ id: string }, unknown, Body>;

export async function list(req: Request, res: Response) {
  sendSuccess(res, await admissions.list(getSchoolId(req), admissionQuerySchema.parse(req.query)));
}

export async function get(req: Request, res: Response) {
  sendSuccess(res, await admissions.get(getSchoolId(req), req.params.id));
}

export async function create(req: Request<{}, unknown, CreateAdmission>, res: Response) {
  sendSuccess(res, await admissions.create(getSchoolId(req), req.body), 201);
}

export function requireSchoolContext(req: Request, _res: Response, next: NextFunction) {
  getSchoolId(req);
  next();
}

export async function requireAdmissionAccess(req: Request, _res: Response, next: NextFunction) {
  await admissions.requireAdmission(getSchoolId(req), req.params.id);
  next();
}

export async function update(req: AdmissionRequest<UpdateAdmission>, res: Response) {
  sendSuccess(res, await admissions.update(getSchoolId(req), req.params.id, req.body));
}

export async function approve(req: AdmissionRequest<ReviewAdmission>, res: Response) {
  sendSuccess(res, await admissions.review(getSchoolId(req), req.params.id, req.user!.userId, req.body, "approve"));
}

export async function reject(req: AdmissionRequest<ReviewAdmission>, res: Response) {
  sendSuccess(res, await admissions.review(getSchoolId(req), req.params.id, req.user!.userId, req.body, "reject"));
}

export async function enroll(req: AdmissionRequest<EnrollAdmission>, res: Response) {
  sendSuccess(res, await admissions.enroll(getSchoolId(req), req.params.id, req.user!.userId, req.body));
}

export async function remove(req: Request, res: Response) {
  await admissions.remove(getSchoolId(req), req.params.id);
  sendSuccess(res, { message: "Admission deleted" });
}
