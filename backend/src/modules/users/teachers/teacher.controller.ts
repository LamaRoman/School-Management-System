import type { NextFunction, Request, Response } from "express";
import { sendSuccess } from "../../../shared/http/response";
import { getSchoolId } from "../../auth/auth";
import * as teachers from "./teacher.service";
import type { CreateTeacher, PermanentDeleteTeacher, ResetTeacherPassword, TeacherSetupEmail, UpdateTeacher } from "./teacher.validation";

type TeacherRequest<Body> = Request<{ id: string }, unknown, Body>;

export function requireSchoolContext(req: Request, _res: Response, next: NextFunction) {
  getSchoolId(req);
  next();
}

export async function list(req: Request, res: Response) {
  sendSuccess(res, await teachers.list(getSchoolId(req)));
}

export async function listAll(req: Request, res: Response) {
  sendSuccess(res, await teachers.list(getSchoolId(req), true));
}

export async function get(req: Request, res: Response) {
  sendSuccess(res, await teachers.get(getSchoolId(req), req.params.id));
}

export async function create(req: Request<{}, unknown, CreateTeacher>, res: Response) {
  sendSuccess(res, await teachers.create(getSchoolId(req), req.body), 201);
}

export async function update(req: TeacherRequest<UpdateTeacher>, res: Response) {
  sendSuccess(res, await teachers.update(getSchoolId(req), req.params.id, req.body));
}

export async function resetPassword(req: TeacherRequest<ResetTeacherPassword>, res: Response) {
  sendSuccess(res, await teachers.resetPassword(getSchoolId(req), req.params.id, req.body));
}

export async function sendSetupEmail(req: TeacherRequest<TeacherSetupEmail>, res: Response) {
  sendSuccess(res, await teachers.sendSetupEmail(getSchoolId(req), req.params.id, req.body.email));
}

export async function deactivate(req: Request, res: Response) {
  sendSuccess(res, await teachers.deactivate(getSchoolId(req), req.params.id));
}

export async function remove(req: TeacherRequest<PermanentDeleteTeacher>, res: Response) {
  sendSuccess(res, await teachers.remove(getSchoolId(req), req.params.id, req.body.confirm));
}
