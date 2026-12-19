import { Router } from "express";
import { validateBody } from "../../../middleware/validate";
import { authenticate, authorize } from "../../auth/auth";
import * as controller from "./grade.controller";
import { createGradeSchema, updateGradeSchema } from "./grade.validation";

const router = Router();
const admin = authorize("ADMIN");

router.get("/", authenticate, controller.list);
router.get("/:id", authenticate, controller.get);
router.post("/", authenticate, admin, validateBody(createGradeSchema), controller.create);
router.put("/:id", authenticate, admin, controller.requireGradeAccess, validateBody(updateGradeSchema), controller.update);
router.delete("/:id", authenticate, admin, controller.requireGradeAccess, controller.remove);

export default router;
