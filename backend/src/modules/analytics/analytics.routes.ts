import { Router } from "express";
import { authenticate, authorize } from "../auth/auth";
import * as controller from "./analytics.controller";

export { clearDashboardCache } from "./analytics.service";

const router = Router();

router.get("/school-setup", authenticate, authorize("ADMIN"), controller.setupProgress);
router.get("/dashboard", authenticate, authorize("ADMIN"), controller.dashboard);
router.get("/absent-students", authenticate, authorize("ADMIN"), controller.absentStudents);

export default router;
