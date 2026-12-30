import type { Request, Response } from "express";
import { BusinessRuleError } from "../../errors/BusinessRuleError";
import { sendSuccess } from "../../shared/http/response";
import { scheduleSchoolDeletion, cancelSchoolDeletion, deleteSchoolNow } from "./schoolDeletion.service";
import { removeSchoolLogo, replaceSchoolLogo } from "./schoolLogo.service";
import * as schools from "./superAdmin.service";
import type { AddSchoolAdmin, CreateSchool, UpdateSchool, UpdateSchoolAccess } from "./superAdmin.validation";

type SchoolRequest<Body> = Request<{ id: string }, unknown, Body>;

export async function listSchools(_req: Request, res: Response) {
  res.set("Cache-Control", "private, no-store");
  sendSuccess(res, await schools.listSchools());
}

export async function getSchool(req: Request, res: Response) {
  res.set("Cache-Control", "private, no-store");
  sendSuccess(res, await schools.getSchool(req.params.id));
}

export async function createSchool(req: Request<{}, unknown, CreateSchool>, res: Response) {
  res.set("Cache-Control", "no-store");
  sendSuccess(res, await schools.createSchool(req.body), 201);
}

export async function updateSchool(req: SchoolRequest<UpdateSchool>, res: Response) {
  res.set("Cache-Control", "private, no-store");
  sendSuccess(res, await schools.updateSchool(req.params.id, req.body));
}

export async function updateSchoolAccess(req: SchoolRequest<UpdateSchoolAccess>, res: Response) {
  sendSuccess(res, await schools.updateSchoolAccess(req.params.id, req.body.isActive));
}

export async function uploadLogo(req: Request, res: Response) {
  res.set("Cache-Control", "private, no-store");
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

export async function cancelDeletion(req: Request, res: Response) {
  sendSuccess(res, await cancelSchoolDeletion(req.params.id));
}

export async function deleteImmediately(req: Request, res: Response) {
  sendSuccess(res, await deleteSchoolNow(req.params.id));
}

export async function listAdmins(req: Request, res: Response) {
  sendSuccess(res, await schools.listAdmins(req.params.id));
}

export async function addAdmin(req: SchoolRequest<AddSchoolAdmin>, res: Response) {
  sendSuccess(res, await schools.addAdmin(req.params.id, req.body), 201);
}

export async function resetAdminPassword(req: Request<{ id: string; userId: string }, unknown, { password: string }>, res: Response) {
  res.set("Cache-Control", "no-store");
  await schools.resetAdminPassword(req.params.id, req.params.userId, req.body.password);
  sendSuccess(res, { message: "School admin password reset" });
}

export async function stats(_req: Request, res: Response) {
  sendSuccess(res, await schools.stats());
}
