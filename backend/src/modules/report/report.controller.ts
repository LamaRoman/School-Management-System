import type { Request,Response } from "express";
import { sendSuccess } from "../../shared/http/response";
import { getSchoolId } from "../auth/auth";
import * as service from "./report.service";
import * as validation from "./report.validation";

export async function listReprintStudents(req: Request, res: Response) {
  sendSuccess(res, await service.listReprintStudents(getSchoolId(req), validation.listReprintStudentsSchema.parse(req.query)));
}

export async function term(req: Request, res: Response) {
  res.set("Cache-Control", "private, no-store");
  sendSuccess(res, await service.term(getSchoolId(req), req.user!, { studentId: req.params.studentId, examTypeId: req.params.examTypeId }));
}

export async function final(req: Request, res: Response) {
  res.set("Cache-Control", "private, no-store");
  sendSuccess(res, await service.final(getSchoolId(req), req.user!, { studentId: req.params.studentId, academicYearId: req.params.academicYearId }));
}
