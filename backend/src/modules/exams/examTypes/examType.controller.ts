import type { Request, Response } from "express";
import { sendSuccess } from "../../../shared/http/response";
import { getSchoolId } from "../../auth/auth";
import * as service from "./examType.service";
import * as queries from "../examQueries.validation";
import { updateSchema } from "./examType.validation";

export async function list(req: Request, res: Response) {
  sendSuccess(res, await service.list(getSchoolId(req), queries.examTypeQuery(req.query)));
}

export async function get(req: Request, res: Response) {
  sendSuccess(res, await service.get(getSchoolId(req), { id: req.params.id }));
}

export async function create(req: Request, res: Response) {
  sendSuccess(res, await service.create(getSchoolId(req), req.body), 201);
}

export async function update(req: Request, res: Response) {
  sendSuccess(res, await service.update(getSchoolId(req), { id: req.params.id }, updateSchema.safeParse(req.body)));
}

export async function remove(req: Request, res: Response) {
  sendSuccess(res, await service.remove(getSchoolId(req), { id: req.params.id }));
}
