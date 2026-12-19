import type { Request, Response } from "express";
import { sendSuccess } from "../../../shared/http/response";
import { getSchoolId } from "../../auth/auth";
import * as service from "./mark.service";
import * as queries from "../examQueries.validation";

export async function list(req: Request, res: Response) {
  sendSuccess(res, await service.list(getSchoolId(req), queries.marksQuery(req.query)));
}

export async function save(req: Request, res: Response) {
  sendSuccess(res, await service.save(getSchoolId(req), req.user!, req.body));
}
