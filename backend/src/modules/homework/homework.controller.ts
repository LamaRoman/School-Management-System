import type { NextFunction, Request, Response } from "express";
import { ForbiddenError } from "../../errors/ForbiddenError";
import { sendSuccess } from "../../shared/http/response";
import { getSchoolId } from "../auth/auth";
import * as homework from "./homework.service";
import { homeworkQuerySchema, type CreateHomework, type UpdateHomework } from "./homework.validation";

export async function list(req: Request, res: Response) {
  sendSuccess(res, await homework.list(getSchoolId(req), req.user!, homeworkQuerySchema.parse(req.query)));
}

export async function get(req: Request, res: Response) {
  sendSuccess(res, await homework.get(getSchoolId(req), req.params.id));
}

export function requireCreateRole(req: Request, _res: Response, next: NextFunction) {
  const role = req.user!.role;
  if (role !== "TEACHER" && role !== "ADMIN") throw new ForbiddenError("Only teachers and admins can create homework");
  next();
}

export async function create(req: Request<{}, unknown, CreateHomework>, res: Response) {
  sendSuccess(res, await homework.create(getSchoolId(req), req.user!, req.body), 201);
}

export async function requireEditAccess(req: Request, _res: Response, next: NextFunction) {
  await homework.requireEditAccess(getSchoolId(req), req.user!, req.params.id);
  next();
}

export async function update(req: Request<{ id: string }, unknown, UpdateHomework>, res: Response) {
  sendSuccess(res, await homework.update(getSchoolId(req), req.params.id, req.body));
}

export async function remove(req: Request, res: Response) {
  await homework.remove(getSchoolId(req), req.user!, req.params.id);
  sendSuccess(res, { message: "Homework removed" });
}
