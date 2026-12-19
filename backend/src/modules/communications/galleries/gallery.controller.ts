import type { NextFunction, Request, Response } from "express";
import { BusinessRuleError } from "../../../errors/BusinessRuleError";
import { sendSuccess } from "../../../shared/http/response";
import { getSchoolId } from "../../auth/auth";
import * as gallery from "./gallery.service";
import { uploadGallerySchema, type UpdateGallery } from "./gallery.validation";

export function requireSchoolContext(req: Request, _res: Response, next: NextFunction) {
  getSchoolId(req);
  next();
}

export async function list(req: Request, res: Response) {
  sendSuccess(res, await gallery.list(getSchoolId(req)));
}

export async function listPublic(req: Request, res: Response) {
  sendSuccess(res, await gallery.listPublic(req.params.identifier));
}

export async function upload(req: Request, res: Response) {
  const schoolId = getSchoolId(req);
  const files = Array.isArray(req.files) ? req.files : [];
  if (!files.length) throw new BusinessRuleError("No file uploaded");
  const info = uploadGallerySchema.parse(req.body);
  sendSuccess(res, await gallery.upload(schoolId, req.user!.userId, files, info), 201);
}

export async function update(req: Request<{ id: string }, unknown, UpdateGallery>, res: Response) {
  sendSuccess(res, await gallery.update(getSchoolId(req), req.params.id, req.body));
}

export async function remove(req: Request, res: Response) {
  await gallery.remove(getSchoolId(req), req.params.id);
  sendSuccess(res, { message: "Photo deleted" });
}
