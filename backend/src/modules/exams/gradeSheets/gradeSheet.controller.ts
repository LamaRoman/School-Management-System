import type { Request, Response } from "express";
import { sendSuccess } from "../../../shared/http/response";
import { getSchoolId } from "../../auth/auth";
import * as service from "./gradeSheet.service";
import * as queries from "../examQueries.validation";

export async function term(req: Request, res: Response) {
  sendSuccess(res, await service.term(getSchoolId(req), req.user!, queries.gradeSheetTermQuery(req.query)));
}

export async function final(req: Request, res: Response) {
  sendSuccess(res, await service.final(getSchoolId(req), req.user!, queries.gradeSheetFinalQuery(req.query)));
}
