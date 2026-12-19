import { Router } from "express";
import { validateBody } from "../../middleware/validate";
import { authenticate, authorize } from "../auth/auth";
import * as controller from "./masterCalendar.controller";
import { createMasterEventSchema, importHolidaysSchema, updateMasterEventSchema } from "./calendar.validation";

const router = Router();
router.use(authenticate, authorize("SUPER_ADMIN"));

router.get("/", controller.list);
router.post("/", validateBody(createMasterEventSchema), controller.create);
router.put("/:id", controller.requireEvent, validateBody(updateMasterEventSchema), controller.update);
router.delete("/:id", controller.remove);
router.post("/import", validateBody(importHolidaysSchema), controller.importHolidays);

export default router;
