import type { Request, Response } from "express";
import { sendSuccess } from "../../shared/http/response";
import { getSchoolId } from "../auth/auth";
import * as service from "./inventory.service";
import * as documents from "./inventoryDocuments.service";
import * as validation from "./inventory.validation";

export async function catalog(req: Request, res: Response) {
  sendSuccess(res, await service.catalog(getSchoolId(req)));
}

export async function createGroup(req: Request, res: Response) {
  sendSuccess(res, await service.createGroup(getSchoolId(req), req.body), 201);
}

export async function createCategory(req: Request, res: Response) {
  sendSuccess(res, await service.createCategory(getSchoolId(req), req.body), 201);
}

export async function createItem(req: Request, res: Response) {
  sendSuccess(res, await service.createItem(getSchoolId(req), req.body), 201);
}

export async function updateItem(req: Request, res: Response) {
  sendSuccess(res, await service.updateItem(getSchoolId(req), req.ip, req.user!, req.params.id, req.body));
}

export async function recordOpening(req: Request, res: Response) {
  sendSuccess(res, await service.recordOpening(getSchoolId(req), req.user!, req.params.id, req.body), 201);
}

export async function createParty(req: Request, res: Response) {
  sendSuccess(res, await service.createParty(getSchoolId(req), req.body), 201);
}

export async function getEvidence(req: Request, res: Response) {
  const record = await documents.getEvidence(getSchoolId(req), req.params.id);
  res.set("Cache-Control", "private, no-store").attachment("supporting-document." + record.evidenceType)
    .type("application/octet-stream").send(record.evidence);
}

export async function listDocuments(req: Request, res: Response) {
  const filters = validation.listDocumentsSchema.parse(req.query);
  sendSuccess(res, await documents.listDocuments(getSchoolId(req), filters));
}

export async function listSettlementOptions(req: Request, res: Response) {
  const filters = validation.settlementOptionsSchema.parse(req.query);
  sendSuccess(res, await documents.listSettlementOptions(getSchoolId(req), filters));
}

export async function postDocument(req: Request, res: Response) {
  const evidence = validation.decodeEvidence(req.body.evidence);
  const { document, created } = await documents.postDocument(
    getSchoolId(req), req.user!, req.body, evidence, req.path === "/entries",
  );
  sendSuccess(res, document, created ? 201 : 200);
}

export async function settleDocument(req: Request, res: Response) {
  sendSuccess(res, await documents.settleDocument(getSchoolId(req), req.user!, req.params.id, req.body));
}


export async function listStudentIssues(req: Request, res: Response) {
  sendSuccess(res, await documents.listStudentIssues(getSchoolId(req), validation.listStudentIssuesSchema.parse(req.query)));
}
export async function issueStudentStock(req: Request, res: Response) {
  const { document, created } = await documents.issueStudentStock(getSchoolId(req), req.user!, req.body);
  sendSuccess(res, document, created ? 201 : 200);
}
export async function returnStudentStock(req: Request, res: Response) {
  const { document, created } = await documents.returnStudentStock(getSchoolId(req), req.user!, req.params.id, req.body);
  sendSuccess(res, document, created ? 201 : 200);
}

export async function exchangeStudentStock(req:Request,res:Response){
  const result=await documents.exchangeStudentStock(getSchoolId(req),req.user!,req.params.id,req.body);
  sendSuccess(res,result,result.created?201:200);
}
