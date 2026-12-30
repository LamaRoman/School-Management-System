import type { NextFunction, Request, Response } from "express";
import { BusinessRuleError } from "../../../errors/BusinessRuleError";
import { sendSuccess } from "../../../shared/http/response";
import { getSchoolId } from "../../auth/auth";
import * as gallery from "./gallery.service";
import { getWebsiteMediaUsage } from "../websiteMediaQuota";
import { uploadGallerySchema, type UpdateGallery } from "./gallery.validation";

export function requireSchoolContext(req: Request, _res: Response, next: NextFunction) {
  getSchoolId(req);
  next();
}

export async function list(req: Request, res: Response) {
  res.set("Cache-Control", "private, no-store");
  sendSuccess(res, await gallery.list(getSchoolId(req)));
}

export async function usage(req: Request, res: Response) {
  sendSuccess(res, await getWebsiteMediaUsage(getSchoolId(req)));
}

export async function listPublic(req: Request, res: Response) {
  sendSuccess(res, await gallery.listPublic(req.params.identifier));
}

export async function upload(req: Request, res: Response) {
  res.set("Cache-Control", "private, no-store");
  const schoolId = getSchoolId(req);
  const files = Array.isArray(req.files) ? req.files : [];
  if (!files.length) throw new BusinessRuleError("No file uploaded");
  const info = uploadGallerySchema.parse(req.body);
  sendSuccess(res, await gallery.upload(schoolId, req.user!.userId, files, info), 201);
}

export async function update(req: Request<{ id: string }, unknown, UpdateGallery>, res: Response) {
  res.set("Cache-Control", "private, no-store");
  sendSuccess(res, await gallery.update(getSchoolId(req), req.params.id, req.body));
}

export async function remove(req: Request, res: Response) {
  await gallery.remove(getSchoolId(req), req.params.id);
  sendSuccess(res, { message: "Photo deleted" });
}

export async function publicImage(req: Request, res: Response) {
  res.set("Cache-Control", "private, no-store");
  res.set("Referrer-Policy", "no-referrer");
  // These DB-verified published redirects are deliberately embeddable by public websites.
  res.set("Cross-Origin-Resource-Policy", "cross-origin");
  res.redirect(302, await gallery.publicImage(req.params.identifier, req.params.id));
}
