import { Router } from "express";
import { validateBody } from "../../../middleware/validate";
import { authenticate, authorize } from "../../auth/auth";
import * as controller from "./staff.controller";
import { createStaffSchema, resetStaffPasswordSchema } from "./staff.validation";

const router = Router();
const admin = authorize("ADMIN");
const checkSchool = controller.requireSchoolContext;

router.get("/", authenticate, admin, controller.list);
router.post("/", authenticate, admin, checkSchool, validateBody(createStaffSchema), controller.create);
router.put("/:id/toggle", authenticate, admin, controller.toggle);
router.put("/:id/reset-password", authenticate, admin, checkSchool, validateBody(resetStaffPasswordSchema), controller.resetPassword);
router.post("/:id/setup-email", authenticate, admin, checkSchool, controller.resendSetupEmail);

export default router;
