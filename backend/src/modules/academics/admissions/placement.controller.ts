import type { NextFunction, Request, Response } from "express";
import { z } from "zod";
import { ForbiddenError } from "../../../errors/ForbiddenError";
import { sendSuccess } from "../../../shared/http/response";
import { getSchoolId } from "../../auth/auth";
import { nepaliMonths } from "../../fees/billing/feeObligations.service";
import * as placements from "./placement.service";

// Basic schools have no dedicated accountant workspace. All other schools use the accountant role.
export function authorizePlacement(req: Request, _res: Response, next: NextFunction) {
  const actor = req.user;
  if (actor?.role !== "ACCOUNTANT" && !(actor?.role === "ADMIN" && actor.subscriptionAccess?.plan === "BASIC")) throw new ForbiddenError("Student placement is managed by the accountant.");
  next();
}
const mode = z.enum(["transfer", "returning"]);
const ids = z.object({ studentId: z.string().min(1), newSectionId: z.string().min(1) });
const transfer = ids.extend({ rollNo: z.number().int().positive().max(2147483647).optional() }).strict();
const enrollment = transfer.extend({ rollNo: z.number().int().positive().max(2147483647), feeStartMonth: z.string().refine(v => nepaliMonths.includes(v)) }).strict();
export const transferPlacementSchema = transfer;
export const returningPlacementSchema = enrollment;
export async function search(req: Request, res: Response) {
  const q = z.object({ search: z.string().trim().min(2).max(200) }).parse(req.query);
  sendSuccess(res, await placements.findAdmissionMatches(getSchoolId(req), q.search));
}
export async function list(req: Request, res: Response) {
  const q = z.object({ mode, search: z.string().max(200).default("") }).parse(req.query);
  sendSuccess(res, await placements.listPlacements(getSchoolId(req), q.mode, q.search.trim()));
}
export async function rolls(req: Request, res: Response) {
  const q = ids.extend({mode}).parse(req.query);
  sendSuccess(res, await placements.availableRolls(getSchoolId(req), q.studentId, q.newSectionId, q.mode));
}
export async function transferStudent(req: Request, res: Response) {
  sendSuccess(res, await placements.moveStudent(getSchoolId(req), req.user!.userId, { studentId: req.body.studentId, newSectionId: req.body.newSectionId, rollNo: req.body.rollNo }, "transfer"));
}
export async function enrollReturning(req: Request, res: Response) {
  sendSuccess(res, await placements.moveStudent(getSchoolId(req), req.user!.userId, { studentId: req.body.studentId, newSectionId: req.body.newSectionId, rollNo: req.body.rollNo, feeStartMonth: req.body.feeStartMonth }, "returning"));
}
export async function oldRolls(req: Request, res: Response) {
  const q = ids.parse(req.query);
  sendSuccess(res, await placements.availableRolls(getSchoolId(req), q.studentId, q.newSectionId, "transfer"));
}
