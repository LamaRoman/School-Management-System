import type { NextFunction, Request, Response } from "express";
import { sendSuccess } from "../../../shared/http/response";
import { getSchoolId } from "../../auth/auth";
import * as students from "./student.service";
import {
  studentQuerySchema, type AssignRolls, type BulkStudents, type CreateStudent,
  type OptionalSubjects, type PermanentDelete, type UpdateStudent,
} from "./student.validation";

type StudentRequest<Body> = Request<{ id: string }, unknown, Body>;

export function requireSchoolContext(req: Request, _res: Response, next: NextFunction) {
  getSchoolId(req);
  next();
}

export async function requireStudentAccess(req: Request, _res: Response, next: NextFunction) {
  await students.requireStudent(getSchoolId(req), req.params.id);
  next();
}

export async function list(req: Request, res: Response) {
  res.set("Cache-Control", "private, no-store");
  const result = await students.list(getSchoolId(req), req.user!, studentQuerySchema.parse(req.query));
  if (!result) return sendSuccess(res, []);
  res.json({ data: result.rows, pagination: result.pagination });
}

export async function get(req: Request, res: Response) {
  res.set("Cache-Control", "private, no-store");
  sendSuccess(res, await students.get(getSchoolId(req), req.user!, req.params.id));
}

export async function listOptionalSubjects(req: Request, res: Response) {
  sendSuccess(res, await students.listOptionalSubjects(getSchoolId(req), req.user!, req.params.id));
}

export async function replaceOptionalSubjects(req: StudentRequest<OptionalSubjects>, res: Response) {
  sendSuccess(res, await students.replaceOptionalSubjects(getSchoolId(req), req.params.id, req.body.subjectIds));
}

export async function create(req: Request<{}, unknown, CreateStudent>, res: Response) {
  res.set("Cache-Control", "private, no-store");
  sendSuccess(res, await students.create(getSchoolId(req), req.user!.userId, req.body), 201);
}

export async function createBulk(req: Request<{}, unknown, BulkStudents>, res: Response) {
  res.set("Cache-Control", "private, no-store");
  sendSuccess(res, await students.createBulk(getSchoolId(req), req.user!, req.body), 201);
}

export async function update(req: StudentRequest<UpdateStudent>, res: Response) {
  res.set("Cache-Control", "private, no-store");
  sendSuccess(res, await students.update(getSchoolId(req), req.user!, req.params.id, req.body));
}

export async function assignRolls(req: Request<{}, unknown, AssignRolls>, res: Response) {
  await students.assignRolls(getSchoolId(req), req.user!, req.body);
  sendSuccess(res, { message: `Roll numbers assigned to ${req.body.assignments.length} students` });
}

export async function deactivate(req: Request, res: Response) {
  await students.deactivate(getSchoolId(req), req.params.id);
  sendSuccess(res, { message: "Student deactivated" });
}

export async function reactivate(req: Request, res: Response) {
  await students.reactivate(getSchoolId(req), req.params.id);
  sendSuccess(res, { message: "Student reactivated" });
}

export async function getDeleteImpact(req: Request, res: Response) {
  sendSuccess(res, await students.getDeleteImpact(getSchoolId(req), req.params.id));
}

export async function remove(req: StudentRequest<PermanentDelete>, res: Response) {
  const name = await students.remove(getSchoolId(req), req.user!.userId, req.params.id, req.body.confirm, req.body.reason, req.body.legacyAdmissionIds);
  sendSuccess(res, { message: `${name} permanently deleted` });
}
