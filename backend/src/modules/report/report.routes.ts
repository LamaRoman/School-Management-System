import { Router } from "express";
import { authenticate, authorize } from "../auth/auth";
import * as controller from "./report.controller";

const router = Router();

router.get("/reprint-students", authenticate, authorize("ADMIN"), controller.listReprintStudents);
router.get("/term/:studentId/:examTypeId", authenticate, controller.term);
router.get("/final/:studentId/:academicYearId", authenticate, controller.final);

export default router;
