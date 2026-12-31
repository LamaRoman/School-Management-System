import { Router } from "express";
import { authenticate, authorize, requireSchoolContext } from "../auth/auth";
import { validateBody } from "../../middleware/validate";
import { z } from "zod";
import { studentCreditRefundSchema } from "../inventory/inventory.validation";
import * as validation from "./fee.validation";
import * as controller from "./fee.controller";
import { getSchoolId } from "../auth/auth";
import { sendSuccess } from "../../shared/http/response";
import { parseEmailTarget, previewDocument, previewWhatsAppDocument, sendDocumentSchema, sendDocument } from "./email/feeDocumentEmail.service";

const router = Router();
// Existing Standard/Pro/legacy customers retain segregation of finance duties.
// Basic has no dedicated accountant seat, so the school admin can operate the core fee workflows.
const accountantOnly = authorize("ACCOUNTANT");
const financeWrite: import('express').RequestHandler = (req,res,next) => {
  if (req.user?.role === 'ADMIN' && req.user.subscriptionAccess?.plan === 'BASIC' && !req.user.subscriptionAccess.readOnly && req.user.subscriptionAccess.features.includes('BASIC_FEES')) return next();
  return accountantOnly(req,res,next);
};

router.get("/document-email", authenticate, authorize("ADMIN", "ACCOUNTANT"), async (req,res) => {
  res.set("Cache-Control","private, no-store");
  sendSuccess(res,await previewDocument(getSchoolId(req),req.user!,parseEmailTarget(req.query)));
});
router.get("/document-whatsapp", authenticate, accountantOnly, async (req,res) => {
  res.set("Cache-Control","private, no-store");
  sendSuccess(res,await previewWhatsAppDocument(getSchoolId(req),req.user!,parseEmailTarget(req.query)));
});
router.post("/document-email", authenticate, accountantOnly, validateBody(sendDocumentSchema), async (req,res) => {
  res.set("Cache-Control","private, no-store");
  sendSuccess(res,await sendDocument(getSchoolId(req),req.user!,req.body));
});
router.get("/categories", authenticate, authorize("ADMIN", "ACCOUNTANT"), controller.listCategories);
router.post("/categories", authenticate, financeWrite, validateBody(validation.createCategorySchema), controller.createCategory);
router.put("/categories/:id", authenticate, financeWrite, validateBody(validation.updateCategorySchema), controller.updateCategory);
router.delete("/categories/:id", authenticate, financeWrite, controller.deactivateCategory);
router.get("/structure", authenticate, authorize("ADMIN", "ACCOUNTANT"), controller.listStructure);
router.post("/structure", authenticate, financeWrite, requireSchoolContext,
  validateBody({ parse: validation.parseStructure }), controller.saveStructure);
router.post("/structure/bulk", authenticate, financeWrite, requireSchoolContext,
  validateBody({ parse: validation.parseReplacementStructure }), controller.replaceStructure);
router.delete("/structure/:id", authenticate, financeWrite, controller.removeStructure);
router.get("/overrides", authenticate, authorize("ADMIN", "ACCOUNTANT"), controller.listOverrides);
router.post("/overrides", authenticate, financeWrite, validateBody(validation.saveOverrideSchema), controller.saveOverride);
router.delete("/overrides/:id", authenticate, financeWrite, controller.removeOverride);
router.get("/assignments", authenticate, authorize("ADMIN", "ACCOUNTANT"), controller.listAssignments);
router.post("/assignments", authenticate, financeWrite, validateBody(validation.saveAssignmentSchema), controller.saveAssignment);
router.delete("/assignments/:id", authenticate, financeWrite, controller.removeAssignment);
router.get("/payments", authenticate, authorize("ADMIN", "ACCOUNTANT"), controller.listPayments);
router.post("/notices", authenticate, accountantOnly, validateBody(validation.issueNoticesSchema), controller.issueNotices);
router.post("/notices/:id/change", authenticate, accountantOnly, requireSchoolContext,
  validateBody(validation.changeNoticeSchema), controller.changeNotice);
router.get("/notices/:id/history", authenticate, authorize("ADMIN", "ACCOUNTANT"), controller.noticeHistory);
router.get("/notices", authenticate, authorize("ADMIN", "ACCOUNTANT"), controller.listNotices);
router.put("/student-ledger/:studentId/fee-start", authenticate, financeWrite, requireSchoolContext,
  validateBody(validation.correctFeeStartSchema), controller.correctFeeStart);
router.post("/student-credit/refunds/:id/correct", authenticate, accountantOnly, requireSchoolContext, validateBody(z.object({reason:z.string().trim().min(1).max(250)})), controller.correctStudentRefund);
router.post("/student-credit/refund", authenticate, accountantOnly, requireSchoolContext, validateBody(studentCreditRefundSchema), controller.refundStudentCredit);
router.post("/payments/bulk", authenticate, financeWrite, validateBody(validation.collectPaymentsSchema), controller.collectPayments);
router.delete("/payments/:id", authenticate, financeWrite, validateBody(validation.correctPaymentSchema), controller.correctPayment);
router.get("/section-overview", authenticate, authorize("ADMIN", "ACCOUNTANT"), controller.sectionOverview);
router.get("/student-ledger/:studentId", authenticate, authorize("ADMIN", "ACCOUNTANT"), controller.studentLedger);
router.get("/receipt/:receiptNumber", authenticate, authorize("ADMIN", "ACCOUNTANT"), controller.getReceipt);
router.get("/months", authenticate, authorize("ADMIN", "ACCOUNTANT"), controller.months);
router.get("/invoice/:studentId", authenticate, authorize("ADMIN", "ACCOUNTANT"), controller.invoice);
router.get("/invoices-bulk", authenticate, authorize("ADMIN", "ACCOUNTANT"), controller.bulkInvoices);

export default router;
