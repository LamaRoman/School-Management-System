import type { NextFunction, Request, Response } from "express";
import { BusinessRuleError } from "../../errors/BusinessRuleError";
import { sendSuccess } from "../../shared/http/response";
import { getSchoolId } from "../auth/auth";
import * as calendar from "./calendar.service";
import { eventQuerySchema, viewYearSchema, type CreateCalendarEvent, type UpdateCalendarEvent } from "./calendar.validation";

export function requireSchoolContext(req: Request, _res: Response, next: NextFunction) {
  getSchoolId(req);
  next();
}

export async function list(req: Request, res: Response) {
  sendSuccess(res, await calendar.list(getSchoolId(req), eventQuerySchema.parse(req.query)));
}

export async function view(req: Request, res: Response) {
  const schoolId = getSchoolId(req);
  const year = viewYearSchema.safeParse(req.query.year);
  if (!year.success) throw new BusinessRuleError("year (BS, e.g. 2083) is required");
  sendSuccess(res, await calendar.view(schoolId, year.data));
}

export async function listPublic(req: Request, res: Response) {
  sendSuccess(res, await calendar.listPublic(req.params.identifier));
}

export async function create(req: Request<{}, unknown, CreateCalendarEvent>, res: Response) {
  sendSuccess(res, await calendar.create(getSchoolId(req), req.user!.userId, req.body), 201);
}

export async function requireEvent(req: Request, _res: Response, next: NextFunction) {
  await calendar.requireEvent(getSchoolId(req), req.params.id);
  next();
}

export async function update(req: Request<{ id: string }, unknown, UpdateCalendarEvent>, res: Response) {
  sendSuccess(res, await calendar.update(getSchoolId(req), req.params.id, req.body));
}

export async function remove(req: Request, res: Response) {
  await calendar.remove(getSchoolId(req), req.params.id);
  sendSuccess(res, { message: "Event deleted" });
}
