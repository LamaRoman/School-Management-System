import { Router } from "express";
import { authenticate, authorize } from "../../auth/auth";
import * as controller from "./gradeSheet.controller";

const router = Router();

router.get("/term", authenticate, authorize("ADMIN", "TEACHER"), controller.term);
router.get("/final", authenticate, authorize("ADMIN", "TEACHER"), controller.final);

export default router;
