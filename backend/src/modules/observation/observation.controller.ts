import type { NextFunction, Request, Response } from "express";
import { BusinessRuleError } from "../../errors/BusinessRuleError";
import { sendSuccess } from "../../shared/http/response";
import { getSchoolId } from "../auth/auth";
import * as observations from "./observation.service";
import {
  categoriesQuerySchema, resultsQuerySchema, type BulkCategories, type CreateCategory, type SaveResults, type UpdateCategory,
} from "./observation.validation";

export function requireSchoolContext(req: Request, _res: Response, next: NextFunction) {
  getSchoolId(req);
  next();
}

export async function listCategories(req: Request, res: Response) {
  const schoolId = getSchoolId(req);
  const query = categoriesQuerySchema.safeParse(req.query);
  if (!query.success) throw new BusinessRuleError("gradeId is required");
  sendSuccess(res, await observations.listCategories(schoolId, query.data.gradeId));
}

export async function createCategory(req: Request<{}, unknown, CreateCategory>, res: Response) {
  sendSuccess(res, await observations.createCategory(getSchoolId(req), req.body), 201);
}

export async function createCategories(req: Request<{}, unknown, BulkCategories>, res: Response) {
  sendSuccess(res, await observations.createCategories(getSchoolId(req), req.body), 201);
}

export async function requireCategoryAccess(req: Request, _res: Response, next: NextFunction) {
  await observations.requireCategory(getSchoolId(req), req.params.id);
  next();
}

export async function updateCategory(req: Request<{ id: string }, unknown, UpdateCategory>, res: Response) {
  sendSuccess(res, await observations.updateCategory(getSchoolId(req), req.params.id, req.body));
}

export async function deactivateCategory(req: Request, res: Response) {
  await observations.deactivateCategory(getSchoolId(req), req.params.id);
  sendSuccess(res, { message: "Category deactivated" });
}

export async function listResults(req: Request, res: Response) {
  const schoolId = getSchoolId(req);
  const query = resultsQuerySchema.safeParse(req.query);
  if (!query.success) throw new BusinessRuleError("sectionId and examTypeId are required");
  sendSuccess(res, await observations.listResults(schoolId, query.data.sectionId, query.data.examTypeId));
}

export async function saveResults(req: Request<{}, unknown, SaveResults>, res: Response) {
  await observations.saveResults(getSchoolId(req), req.user!, req.body);
  sendSuccess(res, { message: `${req.body.entries.length} observations saved` });
}

export async function getStudentResults(req: Request, res: Response) {
  sendSuccess(res, await observations.getStudentResults(getSchoolId(req), req.params.studentId, req.params.examTypeId));
}
