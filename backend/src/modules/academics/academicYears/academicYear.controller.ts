import type { Request, Response } from "express";
import { sendSuccess } from "../../../shared/http/response";
import { getSchoolId } from "../../auth/auth";
import * as years from "./academicYear.service";
import type { CreateAcademicYear, UpdateAcademicYear } from "./academicYear.validation";

export async function list(req: Request, res: Response) {
  sendSuccess(res, await years.list(getSchoolId(req)));
}

export async function getActive(req: Request, res: Response) {
  sendSuccess(res, await years.getActive(getSchoolId(req)));
}

export async function get(req: Request, res: Response) {
  sendSuccess(res, await years.get(getSchoolId(req), req.params.id));
}

export async function create(req: Request<{}, unknown, CreateAcademicYear>, res: Response) {
  sendSuccess(res, await years.create(getSchoolId(req), req.body), 201);
}

export async function update(req: Request<{ id: string }, unknown, UpdateAcademicYear>, res: Response) {
  sendSuccess(res, await years.update(getSchoolId(req), req.params.id, req.body));
}

export async function remove(req: Request, res: Response) {
  await years.remove(getSchoolId(req), req.params.id, req.body.confirm);
  sendSuccess(res, { message: "Academic year deleted" });
}
