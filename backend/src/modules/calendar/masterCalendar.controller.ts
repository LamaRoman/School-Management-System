import type { NextFunction, Request, Response } from "express";
import { sendSuccess } from "../../shared/http/response";
import * as calendar from "./masterCalendar.service";
import { masterEventQuerySchema, type CreateMasterEvent, type ImportHolidays, type UpdateMasterEvent } from "./calendar.validation";

export async function list(req: Request, res: Response) {
  sendSuccess(res, await calendar.list(masterEventQuerySchema.parse(req.query).year));
}

export async function create(req: Request<{}, unknown, CreateMasterEvent>, res: Response) {
  sendSuccess(res, await calendar.create(req.user!.userId, req.body), 201);
}

export async function requireEvent(req: Request, _res: Response, next: NextFunction) {
  await calendar.requireEvent(req.params.id);
  next();
}

export async function update(req: Request<{ id: string }, unknown, UpdateMasterEvent>, res: Response) {
  sendSuccess(res, await calendar.update(req.params.id, req.body));
}

export async function remove(req: Request, res: Response) {
  await calendar.remove(req.params.id);
  sendSuccess(res, { message: "Event deleted" });
}

export async function importHolidays(req: Request<{}, unknown, ImportHolidays>, res: Response) {
  sendSuccess(res, await calendar.importHolidays(req.user!.userId, req.body.year));
}
