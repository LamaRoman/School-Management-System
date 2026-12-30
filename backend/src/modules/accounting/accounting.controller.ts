import { ConflictError } from "../../errors/ConflictError";
import type { Request,Response } from "express";
import { sendSuccess } from "../../shared/http/response";
import { getSchoolId } from "../auth/auth";
import * as service from "./accountingWorkflow.service";
import * as validation from "./accounting.validation";

export async function previewRecognition(req: Request, res: Response) {
  sendSuccess(res, await service.previewRecognition(getSchoolId(req), validation.feeRecognitionPeriod.parse(req.query)));
}

export async function postRecognition(_req: Request, _res: Response) {
  throw new ConflictError("Fee income is recognized automatically; manual posting is not available.");
}

export async function listLedgers(req: Request, res: Response) {
  sendSuccess(res, await service.listLedgers(getSchoolId(req), validation.listLedgersSchema.parse(req.query)));
}

export async function createStarterLedgers(req: Request, res: Response) {
  sendSuccess(res, await service.createStarterLedgers(getSchoolId(req)), 201);
}

export async function createLedger(req: Request, res: Response) {
  sendSuccess(res, await service.createLedger(getSchoolId(req), req.body), 201);
}

export async function updateLedger(req: Request, res: Response) {
  sendSuccess(res, await service.updateLedger(getSchoolId(req), req.ip, req.user!, { id: req.params.id }, req.body));
}

export async function listJournals(req: Request, res: Response) {
  sendSuccess(res, await service.listJournals(getSchoolId(req), validation.listJournalsSchema.parse(req.query)));
}

export async function dayBookRegister(req: Request, res: Response) {
  sendSuccess(res, await service.dayBookRegister(getSchoolId(req), validation.dayBookRegisterSchema.parse(req.query)));
}

export async function dayBook(req: Request, res: Response) {
  sendSuccess(res, await service.dayBook(getSchoolId(req), validation.dayBookSchema.parse(req.query)));
}

export async function financialStatements(req: Request, res: Response) {
  sendSuccess(res, await service.financialStatements(getSchoolId(req), validation.statementRangeSchema.parse(req.query)));
}

export async function cashFlow(req: Request, res: Response) {
  sendSuccess(res, await service.cashFlow(getSchoolId(req), validation.statementRangeSchema.parse(req.query)));
}

export async function feeClearing(req: Request, res: Response) {
  sendSuccess(res, await service.feeClearing(getSchoolId(req), validation.feeClearingSchema.parse(req.query)));
}

export async function bills(req: Request, res: Response) {
  sendSuccess(res, await service.bills(getSchoolId(req), validation.billsSchema.parse(req.query)));
}

export async function billActivity(req: Request, res: Response) {
  sendSuccess(res, await service.billActivity(getSchoolId(req), validation.billActivitySchema.parse(req.query)));
}

export async function ledgerStatement(req: Request, res: Response) {
  sendSuccess(res, await service.ledgerStatement(getSchoolId(req), validation.ledgerStatementSchema.parse(req.query)));
}

export async function listBankMatches(req: Request, res: Response) {
  sendSuccess(res, await service.listBankMatches(getSchoolId(req)));
}

export async function matchBankReceipt(req: Request, res: Response) {
  const result = await service.matchBankReceipt(getSchoolId(req), req.user!, req.body);
  sendSuccess(res, result.match, result.created ? 201 : 200);
}

export async function postJournal(req: Request, res: Response) {
  const result = await service.postJournal(getSchoolId(req), req.user!, req.body);
  sendSuccess(res, result.journal, result.created ? 201 : 200);
}
