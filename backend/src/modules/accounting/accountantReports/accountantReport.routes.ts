import { Router } from "express";
import { authenticate, authorize } from "../../auth/auth";
import * as controller from "./accountantReport.controller";

const router = Router();
const ADMIN_OR_ACCOUNTANT = authorize("ADMIN", "ACCOUNTANT");

router.get("/academic-year-backup", authenticate, authorize("ACCOUNTANT"), controller.academicYearBackup);

router.get("/dashboard-collections", authenticate, ADMIN_OR_ACCOUNTANT, controller.dashboardCollections);
router.get("/daily-cashbook", authenticate, ADMIN_OR_ACCOUNTANT, controller.dailyCashbook);
router.get("/payment-history", authenticate, ADMIN_OR_ACCOUNTANT, controller.paymentHistory);
router.get("/defaulters", authenticate, ADMIN_OR_ACCOUNTANT, controller.defaulters);
router.get("/discounts", authenticate, ADMIN_OR_ACCOUNTANT, controller.discounts);
router.get("/monthly-summary", authenticate, ADMIN_OR_ACCOUNTANT, controller.monthlySummary);
router.get("/student-count", authenticate, ADMIN_OR_ACCOUNTANT, controller.studentCount);

export default router;
