import type { Request, Response } from "express";
import { sendSuccess } from "../../../shared/http/response";
import { getSchoolId } from "../../auth/auth";
import * as assignments from "./teacherAssignment.service";
import { teacherAssignmentQuerySchema, type CreateTeacherAssignment, type CreateSubjectAssignments } from "./teacherAssignment.validation";

export async function list(req: Request, res: Response) {
  sendSuccess(res, await assignments.list(getSchoolId(req), teacherAssignmentQuerySchema.parse(req.query)));
}

export async function listMine(req: Request, res: Response) {
  const teacherId = await assignments.requireLinkedTeacher(req.user!.userId);
  sendSuccess(res, await assignments.listMine(getSchoolId(req), teacherId));
}

export async function create(req: Request<{}, unknown, CreateTeacherAssignment>, res: Response) {
  sendSuccess(res, await assignments.create(getSchoolId(req), req.body), 201);
}

export async function createSubjects(req: Request<{}, unknown, CreateSubjectAssignments>, res: Response) {
  sendSuccess(res, await assignments.createSubjects(getSchoolId(req), req.body), 201);
}

export async function remove(req: Request, res: Response) {
  await assignments.remove(getSchoolId(req), req.params.id);
  sendSuccess(res, { message: "Assignment removed" });
}

export async function revoke(req: Request, res: Response) {
  await assignments.revoke(getSchoolId(req), req.params.id);
  sendSuccess(res, { message: "Temporary access revoked" });
}
