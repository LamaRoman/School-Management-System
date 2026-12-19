import { Router } from "express";
import { authenticate, authorize } from "../auth/auth";
import * as controller from "./pdfReport.controller";

const router = Router();
const reportReader = authorize("ADMIN", "TEACHER");

router.post("/link", authenticate, reportReader, controller.createLink);
router.get("/dl/:token", controller.openLink);
router.get("/term/:studentId/:examTypeId", authenticate, reportReader, controller.term);
router.get("/final/:studentId/:academicYearId", authenticate, reportReader, controller.final);
router.get("/class/term/:sectionId/:examTypeId", authenticate, reportReader, controller.classTerm);
router.get("/class/final/:sectionId/:academicYearId", authenticate, reportReader, controller.classFinal);

export default router;
