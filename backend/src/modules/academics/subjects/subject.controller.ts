import type { NextFunction, Request, Response } from "express";
import { sendSuccess } from "../../../shared/http/response";
import { getSchoolId } from "../../auth/auth";
import * as subjects from "./subject.service";
import { subjectQuerySchema, type CreateSubject, type UpdateSubject, type BulkCreateSubjects } from "./subject.validation";

export async function list(req: Request, res: Response) {
  const { gradeId } = subjectQuerySchema.parse(req.query);
  sendSuccess(res, await subjects.list(getSchoolId(req), gradeId));
}

export async function get(req: Request, res: Response) {
  sendSuccess(res, await subjects.get(getSchoolId(req), req.params.id));
}

export async function create(req: Request<{}, unknown, CreateSubject>, res: Response) {
  sendSuccess(res, await subjects.create(getSchoolId(req), req.body), 201);
}

export async function createBulk(req: Request<{}, unknown, BulkCreateSubjects>, res: Response) {
  sendSuccess(res, await subjects.createBulk(getSchoolId(req), req.body), 201);
}

// Preserve the access check before update validation.
export async function requireSubjectAccess(req: Request, _res: Response, next: NextFunction) {
  await subjects.requireSubject(getSchoolId(req), req.params.id);
  next();
}

export async function update(req: Request<{ id: string }, unknown, UpdateSubject>, res: Response) {
  sendSuccess(res, await subjects.update(getSchoolId(req), req.params.id, req.body));
}

export async function remove(req: Request, res: Response) {
  await subjects.remove(getSchoolId(req), req.params.id);
  sendSuccess(res, { message: "Subject deleted" });
}
