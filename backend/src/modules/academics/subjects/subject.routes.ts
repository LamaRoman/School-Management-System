import { Router } from "express";
import { validateBody } from "../../../middleware/validate";
import { authenticate, authorize } from "../../auth/auth";
import * as controller from "./subject.controller";
import { bulkCreateSubjectsSchema, createSubjectSchema, updateSubjectSchema } from "./subject.validation";

const router = Router();
const admin = authorize("ADMIN");

router.get("/", authenticate, controller.list);
router.get("/:id", authenticate, controller.get);
router.post("/", authenticate, admin, validateBody(createSubjectSchema), controller.create);
router.post("/bulk", authenticate, admin, validateBody(bulkCreateSubjectsSchema), controller.createBulk);
router.put("/:id", authenticate, admin, controller.requireSubjectAccess, validateBody(updateSubjectSchema), controller.update);
router.delete("/:id", authenticate, admin, controller.remove);

export default router;
