import type { NextFunction, Request, Response } from "express";
import { sendSuccess } from "../../shared/http/response";
import { getSchoolId } from "../auth/auth";
import * as report from "./pdfReport.service";
import { reportQuerySchema } from "./pdfReport.validation";

type ReportOutput =
  | { kind: "pdf"; pdfBuffer: Buffer; filename: string }
  | { kind: "preview"; html: string; paperSize: string };

function sendReport(res: Response, output: ReportOutput) {
  if (output.kind === "preview") {
    res.setHeader("Cache-Control", "no-store");
    sendSuccess(res, { html: output.html, paperSize: output.paperSize });
    return;
  }
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `attachment; filename="${output.filename}"`);
  res.setHeader("Content-Length", output.pdfBuffer.length);
  res.send(output.pdfBuffer);
}

export async function createLink(req: Request, res: Response) {
  sendSuccess(res, await report.createLink(getSchoolId(req), req.user!, req.body?.path));
}

export async function openLink(req: Request, res: Response, next: NextFunction) {
  const { route, mode, accessToken } = await report.openLink(req.params.token);
  // Route the download as the link's user, even if the browser has another user signed in.
  delete req.cookies?.zs_access_token;
  req.headers.authorization = `Bearer ${accessToken}`;
  req.query = { mode };
  res.setHeader("Cache-Control", "no-store");
  req.url = route;
  next();
}

export async function term(req: Request, res: Response) {
  const { mode, format } = reportQuerySchema.parse(req.query);
  const { studentId, examTypeId } = req.params;
  sendReport(res, await report.term(getSchoolId(req), req.user!, studentId, examTypeId, mode, format));
}

export async function final(req: Request, res: Response) {
  const { mode, format } = reportQuerySchema.parse(req.query);
  const { studentId, academicYearId } = req.params;
  sendReport(res, await report.final(getSchoolId(req), req.user!, studentId, academicYearId, mode, format));
}

export async function classTerm(req: Request, res: Response) {
  const { mode, format } = reportQuerySchema.parse(req.query);
  const { sectionId, examTypeId } = req.params;
  sendReport(res, await report.classTerm(getSchoolId(req), req.user!, sectionId, examTypeId, mode, format));
}

export async function classFinal(req: Request, res: Response) {
  const { mode, format } = reportQuerySchema.parse(req.query);
  const { sectionId, academicYearId } = req.params;
  sendReport(res, await report.classFinal(getSchoolId(req), req.user!, sectionId, academicYearId, mode, format));
}
