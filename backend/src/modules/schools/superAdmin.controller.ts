import type { Request, Response } from "express";
import { BusinessRuleError } from "../../errors/BusinessRuleError";
import { sendSuccess } from "../../shared/http/response";
import { scheduleSchoolDeletion } from "./schoolDeletion.service";
import { removeSchoolLogo, replaceSchoolLogo } from "./schoolLogo.service";
import * as schools from "./superAdmin.service";
import type { AddSchoolAdmin, CreateSchool, UpdateSchool } from "./superAdmin.validation";

type SchoolRequest<Body> = Request<{ id: string }, unknown, Body>;

export async function listSchools(_req: Request, res: Response) {
  sendSuccess(res, await schools.listSchools());
}

export async function getSchool(req: Request, res: Response) {
  sendSuccess(res, await schools.getSchool(req.params.id));
}

export async function createSchool(req: Request<{}, unknown, CreateSchool>, res: Response) {
  sendSuccess(res, await schools.createSchool(req.body), 201);
}

export async function updateSchool(req: SchoolRequest<UpdateSchool>, res: Response) {
  sendSuccess(res, await schools.updateSchool(req.params.id, req.body));
}

export async function uploadLogo(req: Request, res: Response) {
  if (!req.file) throw new BusinessRuleError("No file uploaded");
  sendSuccess(res, await replaceSchoolLogo(req.params.id, req.file));
}

export async function removeLogo(req: Request, res: Response) {
  await removeSchoolLogo(req.params.id);
  sendSuccess(res, { message: "Logo removed" });
}

export async function deleteSchool(req: Request, res: Response) {
  sendSuccess(res, { deleteAfter: await scheduleSchoolDeletion(req.params.id) }, 202);
}

export async function listAdmins(req: Request, res: Response) {
  sendSuccess(res, await schools.listAdmins(req.params.id));
}

export async function addAdmin(req: SchoolRequest<AddSchoolAdmin>, res: Response) {
  sendSuccess(res, await schools.addAdmin(req.params.id, req.body), 201);
}

export async function stats(_req: Request, res: Response) {
  sendSuccess(res, await schools.stats());
}
