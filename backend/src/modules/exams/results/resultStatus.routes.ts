import { Router } from "express";
import { authenticate, authorize } from "../../auth/auth";
import { validateBody } from "../../../middleware/validate";
import * as validation from "./resultStatus.validation";
import * as controller from "./resultStatus.controller";

const router = Router();

router.get("/section/:sectionId/:examTypeId", authenticate, authorize("ADMIN", "TEACHER"), controller.sectionStatus);
router.get("/overview", authenticate, authorize("ADMIN"), controller.overview);
router.post("/ready", authenticate, authorize("ADMIN", "TEACHER"), validateBody(validation.markReadySchema), controller.markReady);
router.post("/reopen", authenticate, authorize("ADMIN", "TEACHER"), validateBody(validation.reopenSchema), controller.reopen);
router.post("/attendance", authenticate, authorize("TEACHER"), validateBody(validation.saveAttendanceSchema), controller.saveAttendance);

export default router;
