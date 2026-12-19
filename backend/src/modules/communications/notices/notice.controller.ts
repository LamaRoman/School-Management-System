import type { NextFunction, Request, Response } from "express";
import { ForbiddenError } from "../../../errors/ForbiddenError";
import { sendSuccess } from "../../../shared/http/response";
import { getSchoolId } from "../../auth/auth";
import * as notices from "./notice.service";
import { noticeQuerySchema, type CreateNotice, type UpdateNotice } from "./notice.validation";

export async function list(req: Request, res: Response) {
  sendSuccess(res, await notices.list(getSchoolId(req), req.user!, noticeQuerySchema.parse(req.query)));
}

export async function get(req: Request, res: Response) {
  sendSuccess(res, await notices.get(getSchoolId(req), req.params.id));
}

export function requireCreateAccess(req: Request, _res: Response, next: NextFunction) {
  getSchoolId(req);
  const { role } = req.user!;
  if (role !== "ADMIN" && role !== "TEACHER" && role !== "ACCOUNTANT") {
    throw new ForbiddenError("Not authorized to create notices");
  }
  next();
}

export async function create(req: Request<{}, unknown, CreateNotice>, res: Response) {
  sendSuccess(res, await notices.create(getSchoolId(req), req.user!, req.body), 201);
}

export async function requireEditAccess(req: Request, _res: Response, next: NextFunction) {
  await notices.requireEditAccess(getSchoolId(req), req.user!, req.params.id);
  next();
}

export async function update(req: Request<{ id: string }, unknown, UpdateNotice>, res: Response) {
  sendSuccess(res, await notices.update(getSchoolId(req), req.params.id, req.body));
}

export async function remove(req: Request, res: Response) {
  await notices.remove(getSchoolId(req), req.user!, req.params.id);
  sendSuccess(res, { message: "Notice deleted" });
}
