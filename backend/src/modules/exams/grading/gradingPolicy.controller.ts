import type { Request, Response } from "express";
import { sendSuccess } from "../../../shared/http/response";
import { getSchoolId } from "../../auth/auth";
import * as service from "./gradingPolicy.service";
import * as queries from "../examQueries.validation";

export async function scale(_req: Request, res: Response) {
  sendSuccess(res, await service.scale());
}

export async function list(req: Request, res: Response) {
  sendSuccess(res, await service.list(getSchoolId(req), queries.gradingPolicyQuery(req.query)));
}

export async function save(req: Request, res: Response) {
  sendSuccess(res, await service.save(getSchoolId(req), req.body));
}
