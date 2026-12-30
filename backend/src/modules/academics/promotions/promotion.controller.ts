import type { Request, Response } from "express";
import { BusinessRuleError } from "../../../errors/BusinessRuleError";
import { sendSuccess } from "../../../shared/http/response";
import { getSchoolId } from "../../auth/auth";
import * as promotions from "./promotion.service";
import {
  promotionQuerySchema, transferRollsSchema, type CopyStructure, type PromoteStudents, type TransferStudent,
} from "./promotion.validation";

export async function transfer(req: Request<{}, unknown, TransferStudent>, res: Response) {
  sendSuccess(res, await promotions.transfer(getSchoolId(req), req.body));
}

export async function transferRolls(req: Request, res: Response) {
  sendSuccess(res, await promotions.transferRolls(getSchoolId(req), transferRollsSchema.parse(req.query)));
}

export async function copyStructure(req: Request<{}, unknown, CopyStructure>, res: Response) {
  sendSuccess(res, await promotions.copyStructure(getSchoolId(req), req.body));
}

export async function listStudents(req: Request, res: Response) {
  const schoolId = getSchoolId(req);
  const query = promotionQuerySchema.safeParse(req.query);
  if (!query.success) throw new BusinessRuleError("sourceYearId and gradeId are required");
  sendSuccess(res, await promotions.listStudents(schoolId, query.data));
}

export async function promote(req: Request<{}, unknown, PromoteStudents>, res: Response) {
  sendSuccess(res, await promotions.promote(getSchoolId(req), req.body));
}
