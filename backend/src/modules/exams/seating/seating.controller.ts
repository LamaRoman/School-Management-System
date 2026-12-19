import type { Request, Response } from "express";
import { sendSuccess } from "../../../shared/http/response";
import { getSchoolId } from "../../auth/auth";
import * as service from "./seating.service";
import * as queries from "../examQueries.validation";

export async function listRooms(req: Request, res: Response) {
  sendSuccess(res, await service.listRooms(getSchoolId(req)));
}

export async function createRoom(req: Request, res: Response) {
  sendSuccess(res, await service.createRoom(getSchoolId(req), req.body), 201);
}

export async function updateRoom(req: Request, res: Response) {
  sendSuccess(res, await service.updateRoom(getSchoolId(req), { id: req.params.id }, req.body));
}

export async function deactivateRoom(req: Request, res: Response) {
  sendSuccess(res, await service.deactivateRoom(getSchoolId(req), { id: req.params.id }));
}

export async function listAllocations(req: Request, res: Response) {
  sendSuccess(res, await service.listAllocations(getSchoolId(req), queries.seatingQuery(req.query)));
}

export async function generate(req: Request, res: Response) {
  sendSuccess(res, await service.generate(getSchoolId(req), req.body));
}

export async function clearAllocations(req: Request, res: Response) {
  sendSuccess(res, await service.clearAllocations(getSchoolId(req), queries.seatingQuery(req.query)));
}
