import type { NextFunction, Request, Response } from "express";
import { sendSuccess } from "../../../shared/http/response";
import { getSchoolId } from "../../auth/auth";
import { verifyGrade } from "../../schools/schoolScope";
import * as grades from "./grade.service";
import { gradeQuerySchema, type CreateGrade, type UpdateGrade } from "./grade.validation";

export async function list(req: Request, res: Response) {
  const { academicYearId } = gradeQuerySchema.parse(req.query);
  sendSuccess(res, await grades.list(getSchoolId(req), academicYearId));
}

export async function get(req: Request, res: Response) {
  sendSuccess(res, await grades.get(getSchoolId(req), req.params.id));
}

export async function create(req: Request<{}, unknown, CreateGrade>, res: Response) {
  sendSuccess(res, await grades.create(getSchoolId(req), req.body), 201);
}

// Keep inaccessible grades at 404 even when the update body is malformed.
export async function requireGradeAccess(req: Request, _res: Response, next: NextFunction) {
  await verifyGrade(req.params.id, getSchoolId(req));
  next();
}

export async function update(req: Request<{ id: string }, unknown, UpdateGrade>, res: Response) {
  sendSuccess(res, await grades.update(getSchoolId(req), req.params.id, req.body));
}

export async function remove(req: Request, res: Response) {
  await grades.remove(getSchoolId(req), req.params.id);
  sendSuccess(res, { message: "Grade deleted" });
}
