import type { Request, Response } from "express";
import { sendSuccess } from "../../../shared/http/response";
import { getSchoolId } from "../../auth/auth";
import * as service from "./examRoutine.service";
import * as queries from "../examQueries.validation";

export async function list(req: Request, res: Response) {
  sendSuccess(res, await service.list(getSchoolId(req), queries.examRoutineQuery(req.query)));
}

export async function create(req: Request, res: Response) {
  sendSuccess(res, await service.create(getSchoolId(req), req.body), 201);
}

export async function createBulk(req: Request, res: Response) {
  sendSuccess(res, await service.createBulk(getSchoolId(req), req.body), 201);
}

export async function update(req: Request, res: Response) {
  sendSuccess(res, await service.update(getSchoolId(req), { id: req.params.id }, req.body));
}

export async function remove(req: Request, res: Response) {
  sendSuccess(res, await service.remove(getSchoolId(req), { id: req.params.id }));
}

export async function copy(req: Request, res: Response) {
  sendSuccess(res, await service.copy(getSchoolId(req), req.body));
}
