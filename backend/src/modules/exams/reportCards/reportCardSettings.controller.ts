import type { Request,Response } from "express";
import { sendSuccess } from "../../../shared/http/response";
import { getSchoolId } from "../../auth/auth";
import * as service from "./reportCardSettings.service";

export async function get(req: Request, res: Response) {
  sendSuccess(res, await service.get(getSchoolId(req)));
}

export async function update(req: Request, res: Response) {
  sendSuccess(res, await service.update(getSchoolId(req), req.body));
}
