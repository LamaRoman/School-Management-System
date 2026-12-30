import type { Request, Response } from "express";
import { sendSuccess } from "../../shared/http/response";
import { getSchoolId } from "../auth/auth";
import * as report from "./reportCardPreview.service";
import { reportQuerySchema } from "./reportCardPreview.validation";

function sendReport(res: Response, output: { html: string; paperSize: string }) {
  res.setHeader("Cache-Control", "no-store");
  sendSuccess(res, output);
}

export async function term(req: Request, res: Response) {
  const { mode } = reportQuerySchema.parse(req.query);
  const { studentId, examTypeId } = req.params;
  sendReport(res, await report.term(getSchoolId(req), req.user!, studentId, examTypeId, mode));
}

export async function final(req: Request, res: Response) {
  const { mode } = reportQuerySchema.parse(req.query);
  const { studentId, academicYearId } = req.params;
  sendReport(res, await report.final(getSchoolId(req), req.user!, studentId, academicYearId, mode));
}

export async function classTerm(req: Request, res: Response) {
  const { mode } = reportQuerySchema.parse(req.query);
  const { sectionId, examTypeId } = req.params;
  sendReport(res, await report.classTerm(getSchoolId(req), req.user!, sectionId, examTypeId, mode));
}

export async function classFinal(req: Request, res: Response) {
  const { mode } = reportQuerySchema.parse(req.query);
  const { sectionId, academicYearId } = req.params;
  sendReport(res, await report.classFinal(getSchoolId(req), req.user!, sectionId, academicYearId, mode));
}
