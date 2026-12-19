import { Router } from "express";
import { validateBody } from "../../middleware/validate";
import { authenticate, authorize } from "../auth/auth";
import * as controller from "./calendar.controller";
import { createCalendarEventSchema, updateCalendarEventSchema } from "./calendar.validation";

const router = Router();
const admin = authorize("ADMIN");

router.get("/", authenticate, admin, controller.list);
router.get("/view", authenticate, authorize("ADMIN", "TEACHER", "ACCOUNTANT"), controller.view);
router.post("/", authenticate, admin, controller.requireSchoolContext, validateBody(createCalendarEventSchema), controller.create);
router.put("/:id", authenticate, admin, controller.requireEvent, validateBody(updateCalendarEventSchema), controller.update);
router.delete("/:id", authenticate, admin, controller.remove);

export default router;
