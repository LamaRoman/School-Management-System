import { Router } from "express";
import { validateBody } from "../../middleware/validate";
import { authenticate, authorize } from "../auth/auth";
import * as controller from "./dailyAttendance.controller";
import { saveAttendanceSchema } from "./dailyAttendance.validation";

const router = Router();
const staff = authorize("ADMIN", "TEACHER");

router.get("/", authenticate, staff, controller.list);
router.get("/day", authenticate, staff, controller.day);
router.post("/bulk", authenticate, staff, validateBody(saveAttendanceSchema), controller.save);
router.get("/summary", authenticate, controller.summary);
router.get("/student/:studentId", authenticate, staff, controller.studentMonths);

export default router;
