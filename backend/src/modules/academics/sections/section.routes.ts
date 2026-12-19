import { Router } from "express";
import { validateBody } from "../../../middleware/validate";
import { authenticate, authorize } from "../../auth/auth";
import * as controller from "./section.controller";
import { createSectionSchema, updateSectionSchema } from "./section.validation";

const router = Router();
const admin = authorize("ADMIN");

router.get("/", authenticate, controller.list);
router.get("/:id", authenticate, controller.get);
router.post("/", authenticate, admin, validateBody(createSectionSchema), controller.create);
router.put("/:id", authenticate, admin, controller.requireSectionAccess, validateBody(updateSectionSchema), controller.update);
router.delete("/:id", authenticate, admin, controller.remove);

export default router;
