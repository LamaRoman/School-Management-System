import type { NextFunction, Request, Response } from "express";
import { BusinessRuleError } from "../../../errors/BusinessRuleError";
import { sendSuccess } from "../../../shared/http/response";
import { getSchoolId } from "../../auth/auth";
import * as announcements from "./announcement.service";
import type { ToggleAnnouncement } from "./announcement.validation";

export function requireSchoolContext(req: Request, _res: Response, next: NextFunction) {
  getSchoolId(req);
  next();
}

export async function list(req: Request, res: Response) {
  res.set("Cache-Control", "private, no-store");
  sendSuccess(res, await announcements.list(getSchoolId(req)));
}

export async function getPublic(req: Request, res: Response) {
  sendSuccess(res, await announcements.getPublic(req.params.identifier));
}

export async function create(req: Request, res: Response) {
  res.set("Cache-Control", "private, no-store");
  const schoolId = getSchoolId(req);
  if (!req.file) throw new BusinessRuleError("No file uploaded");
  sendSuccess(res, await announcements.create(schoolId, req.user!.userId, req.file), 201);
}

export async function toggle(req: Request<{ id: string }, unknown, ToggleAnnouncement>, res: Response) {
  res.set("Cache-Control", "private, no-store");
  sendSuccess(res, await announcements.toggle(getSchoolId(req), req.params.id, req.body.isActive));
}

export async function remove(req: Request, res: Response) {
  await announcements.remove(getSchoolId(req), req.params.id);
  sendSuccess(res, { message: "Announcement deleted" });
}

export async function publicImage(req: Request, res: Response) {
  res.set("Cache-Control", "private, no-store");
  res.set("Referrer-Policy", "no-referrer");
  // These DB-verified published redirects are deliberately embeddable by public websites.
  res.set("Cross-Origin-Resource-Policy", "cross-origin");
  res.redirect(302, await announcements.publicImage(req.params.identifier, req.params.id));
}
