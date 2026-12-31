import type { Request, Response } from "express";
import { sendSuccess } from "../../shared/http/response";
import { getSchoolId } from "../auth/auth";
import { checkSubscriptionAccess } from "../subscriptions/subscription.policy";
import { refundStudentCredit as refundCredit,correctStudentRefund as correctRefund } from "../inventory/studentCredit.service";
import * as feeConfig from "./configuration/feeConfig.service";
import * as feeNoticeRegister from "./notices/feeNoticeRegister.service";
import * as feePayment from "./payments/feePayment.service";
import * as feeLedger from "./billing/feeLedger.service";
import * as validation from "./fee.validation";

export async function listCategories(req: Request, res: Response) {
  sendSuccess(res, await feeConfig.listCategories(getSchoolId(req)));
}

export async function createCategory(req: Request, res: Response) {
  sendSuccess(res, await feeConfig.createCategory(getSchoolId(req), req.body), 201);
}

export async function updateCategory(req: Request, res: Response) {
  sendSuccess(res, await feeConfig.updateCategory(getSchoolId(req), { id: req.params.id }, req.body));
}

export async function deactivateCategory(req: Request, res: Response) {
  sendSuccess(res, await feeConfig.deactivateCategory(getSchoolId(req), { id: req.params.id }));
}

export async function listStructure(req: Request, res: Response) {
  sendSuccess(res, await feeConfig.listStructure(getSchoolId(req), validation.structureQuery(req.query)));
}

export async function saveStructure(req: Request, res: Response) {
  sendSuccess(res, await feeConfig.saveStructure(getSchoolId(req), req.body), 201);
}

export async function replaceStructure(req: Request, res: Response) {
  sendSuccess(res, await feeConfig.replaceStructure(getSchoolId(req), req.body), 201);
}

export async function removeStructure(req: Request, res: Response) {
  sendSuccess(res, await feeConfig.removeStructure(getSchoolId(req), { id: req.params.id }, validation.timelineRemovalMonth(req.query, req.body)));
}

export async function listOverrides(req: Request, res: Response) {
  sendSuccess(res, await feeConfig.listOverrides(getSchoolId(req), validation.overrideQuery(req.query)));
}

export async function saveOverride(req: Request, res: Response) {
  sendSuccess(res, await feeConfig.saveOverride(getSchoolId(req), validation.parseOverride(req.body)));
}

export async function removeOverride(req: Request, res: Response) {
  sendSuccess(res, await feeConfig.removeOverride(getSchoolId(req), { id: req.params.id }, validation.timelineRemovalMonth(req.query, req.body)));
}

export async function listAssignments(req: Request, res: Response) {
  sendSuccess(res, await feeConfig.listAssignments(getSchoolId(req), validation.assignmentQuery(req.query)));
}

export async function saveAssignment(req: Request, res: Response) {
  sendSuccess(res, await feeConfig.saveAssignment(getSchoolId(req), validation.parseAssignment(req.body)), 201);
}

export async function removeAssignment(req: Request, res: Response) {
  sendSuccess(res, await feeConfig.removeAssignment(getSchoolId(req), { id: req.params.id }, validation.timelineRemovalMonth(req.query, req.body)));
}

export async function listPayments(req: Request, res: Response) {
  res.json(await feePayment.listPayments(getSchoolId(req), validation.paymentsQuery(req.query)));
}

export async function issueNotices(req: Request, res: Response) {
  sendSuccess(res, await feeNoticeRegister.issueNotices(getSchoolId(req), req.user!, req.body));
}

export async function changeNotice(req: Request, res: Response) {
  sendSuccess(res, await feeNoticeRegister.changeNotice(getSchoolId(req), req.user!, { id: req.params.id }, req.body));
}

export async function noticeHistory(req: Request, res: Response) {
  const history = await feeNoticeRegister.noticeHistory(getSchoolId(req), { id: req.params.id });
  res.set("Cache-Control", "private, no-store");
  sendSuccess(res, history);
}

export async function listNotices(req: Request, res: Response) {
  const notices = await feeNoticeRegister.listNotices(getSchoolId(req), validation.listNoticesSchema.parse(req.query));
  res.set("Cache-Control", "private, no-store");
  sendSuccess(res, notices);
}

export async function correctFeeStart(req: Request, res: Response) {
  const data = await feePayment.correctFeeStart(getSchoolId(req), req.user!, { studentId: req.params.studentId }, req.body);
  res.json({ success: true, data });
}

export async function collectPayments(req: Request, res: Response) {
  const result = await feePayment.collectPayments(getSchoolId(req), req.ip, req.user!, req.body);
  if ("matchingReceipt" in result) {
    res.status(409).json({
      error: `A matching payment is already recorded as ${result.matchingReceipt}.`,
      matchingReceipt: result.matchingReceipt,
    });
    return;
  }
  const { created, ...receipt } = result;
  sendSuccess(res, receipt, created ? 201 : 200);
}

export async function correctPayment(req: Request, res: Response) {
  sendSuccess(res, await feePayment.correctPayment(getSchoolId(req), req.ip, req.user!, { id: req.params.id, reason: req.body.reason }));
}

export async function sectionOverview(req: Request, res: Response) {
  sendSuccess(res, await feeLedger.sectionOverview(getSchoolId(req), validation.sectionOverviewQuery(req.query)));
}

export async function studentLedger(req: Request, res: Response) {
  sendSuccess(res, await feeLedger.studentLedger(getSchoolId(req), { studentId: req.params.studentId }, validation.ledgerQuery(req.query)));
}

export async function getReceipt(req: Request, res: Response) {
  const user = req.user!;
  const access = user.subscriptionAccess;
  // Mirror the existing finance-write role and subscription check. No writable
  // allocation IDs are provided to read-only users; the DELETE remains guarded.
  const canCorrect = !!access && (user.role === "ACCOUNTANT" || (user.role === "ADMIN" && access.plan === "BASIC"))
    && !checkSubscriptionAccess(access, "DELETE", "/fees/payments/id", user.role);
  res.set("Cache-Control", "private, no-store");
  sendSuccess(res, await feeLedger.getReceipt(getSchoolId(req), { receiptNumber: req.params.receiptNumber, canCorrect }));
}

export async function months(_req: Request, res: Response) {
  sendSuccess(res, await feeLedger.months());
}

export async function invoice(req: Request, res: Response) {
  res.set("Cache-Control", "private, no-store");
  sendSuccess(res, await feeLedger.invoice(getSchoolId(req), { studentId: req.params.studentId }, validation.invoiceQuery(req.query)));
}

export async function bulkInvoices(req: Request, res: Response) {
  sendSuccess(res, await feeLedger.bulkInvoices(getSchoolId(req), validation.bulkInvoicesQuery(req.query)));
}

export async function refundStudentCredit(req:Request,res:Response){
  const result=await refundCredit(getSchoolId(req),req.user!,req.body);
  sendSuccess(res,result,result.created?201:200);
}

export async function correctStudentRefund(req:Request,res:Response){
  const result=await correctRefund(getSchoolId(req),req.user!,req.params.id,req.body.reason);
  sendSuccess(res,result,result.created?201:200);
}
