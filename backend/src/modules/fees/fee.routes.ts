import { Router } from "express";
import { authenticate, authorize } from "../auth/auth";
import { validateBody } from "../../middleware/validate";
import * as validation from "./fee.validation";
import * as controller from "./fee.controller";

const router = Router();
const financeWrite = authorize("ACCOUNTANT");

router.get("/categories", authenticate, authorize("ADMIN", "ACCOUNTANT"), controller.listCategories);
router.post("/categories", authenticate, financeWrite, validateBody(validation.createCategorySchema), controller.createCategory);
router.put("/categories/:id", authenticate, financeWrite, validateBody(validation.updateCategorySchema), controller.updateCategory);
router.delete("/categories/:id", authenticate, financeWrite, controller.deactivateCategory);
router.get("/structure", authenticate, authorize("ADMIN", "ACCOUNTANT"), controller.listStructure);
router.post("/structure", authenticate, financeWrite, controller.saveStructure);
router.post("/structure/bulk", authenticate, financeWrite, controller.replaceStructure);
router.delete("/structure/:id", authenticate, financeWrite, controller.removeStructure);
router.get("/overrides", authenticate, authorize("ADMIN", "ACCOUNTANT"), controller.listOverrides);
router.post("/overrides", authenticate, financeWrite, validateBody(validation.saveOverrideSchema), controller.saveOverride);
router.delete("/overrides/:id", authenticate, financeWrite, controller.removeOverride);
router.get("/assignments", authenticate, authorize("ADMIN", "ACCOUNTANT"), controller.listAssignments);
router.post("/assignments", authenticate, financeWrite, validateBody(validation.saveAssignmentSchema), controller.saveAssignment);
router.delete("/assignments/:id", authenticate, financeWrite, controller.removeAssignment);
router.get("/payments", authenticate, authorize("ADMIN", "ACCOUNTANT"), controller.listPayments);
router.post("/notices", authenticate, financeWrite, validateBody(validation.issueNoticesSchema), controller.issueNotices);
router.post("/notices/:id/change", authenticate, financeWrite, controller.changeNotice);
router.get("/notices/:id/history", authenticate, authorize("ADMIN", "ACCOUNTANT"), controller.noticeHistory);
router.get("/notices", authenticate, authorize("ADMIN", "ACCOUNTANT"), controller.listNotices);
router.put("/student-ledger/:studentId/fee-start", authenticate, financeWrite, controller.correctFeeStart);
router.post("/payments/bulk", authenticate, financeWrite, validateBody(validation.collectPaymentsSchema), controller.collectPayments);
router.delete("/payments/:id", authenticate, financeWrite, controller.correctPayment);
router.get("/section-overview", authenticate, authorize("ADMIN", "ACCOUNTANT"), controller.sectionOverview);
router.get("/student-ledger/:studentId", authenticate, authorize("ADMIN", "ACCOUNTANT"), controller.studentLedger);
router.get("/receipt/:receiptNumber", authenticate, authorize("ADMIN", "ACCOUNTANT"), controller.getReceipt);
router.get("/months", authenticate, authorize("ADMIN", "ACCOUNTANT"), controller.months);
router.get("/invoice/:studentId", authenticate, authorize("ADMIN", "ACCOUNTANT"), controller.invoice);
router.get("/invoices-bulk", authenticate, authorize("ADMIN", "ACCOUNTANT"), controller.bulkInvoices);

export default router;
