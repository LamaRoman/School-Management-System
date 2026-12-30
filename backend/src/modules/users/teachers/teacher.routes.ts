import { Router } from "express";
import { validateBody } from "../../../middleware/validate";
import { authenticate, authorize } from "../../auth/auth";
import * as controller from "./teacher.controller";
import {
  createTeacherSchema, permanentDeleteTeacherSchema, resetTeacherPasswordSchema, teacherSetupEmailSchema, updateTeacherSchema,
} from "./teacher.validation";

const router = Router();
const admin = authorize("ADMIN");
const checkSchool = controller.requireSchoolContext;

router.get("/", authenticate, admin, controller.list);
router.get("/all", authenticate, admin, controller.listAll);
router.get("/:id", authenticate, admin, controller.get);
router.post("/", authenticate, admin, checkSchool, validateBody(createTeacherSchema), controller.create);
router.put("/:id", authenticate, admin, checkSchool, validateBody(updateTeacherSchema), controller.update);
router.post("/:id/reset-password", authenticate, admin, checkSchool, validateBody(resetTeacherPasswordSchema), controller.resetPassword);
router.post("/:id/setup-email", authenticate, admin, checkSchool, validateBody(teacherSetupEmailSchema), controller.sendSetupEmail);
router.delete("/:id", authenticate, admin, controller.deactivate);
router.delete("/:id/permanent", authenticate, admin, checkSchool, validateBody(permanentDeleteTeacherSchema), controller.remove);

export default router;
