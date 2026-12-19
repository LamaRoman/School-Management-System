import type { NextFunction, Request, Response } from "express";
import { sendSuccess } from "../../../shared/http/response";
import { getSchoolId } from "../../auth/auth";
import * as sections from "./section.service";
import { sectionQuerySchema, type CreateSection, type UpdateSection } from "./section.validation";

export async function list(req: Request, res: Response) {
  const { gradeId } = sectionQuerySchema.parse(req.query);
  sendSuccess(res, await sections.list(getSchoolId(req), gradeId));
}

export async function get(req: Request, res: Response) {
  sendSuccess(res, await sections.get(getSchoolId(req), req.params.id));
}

export async function create(req: Request<{}, unknown, CreateSection>, res: Response) {
  sendSuccess(res, await sections.create(getSchoolId(req), req.body), 201);
}

// Preserve the access check before update validation.
export async function requireSectionAccess(req: Request, _res: Response, next: NextFunction) {
  await sections.requireSection(getSchoolId(req), req.params.id);
  next();
}

export async function update(req: Request<{ id: string }, unknown, UpdateSection>, res: Response) {
  sendSuccess(res, await sections.update(getSchoolId(req), req.params.id, req.body));
}

export async function remove(req: Request, res: Response) {
  await sections.remove(getSchoolId(req), req.params.id);
  sendSuccess(res, { message: "Section deleted" });
}
