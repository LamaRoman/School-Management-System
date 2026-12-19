import { Router } from "express";
import { validateBody } from "../../middleware/validate";
import { authenticate } from "../auth/auth";
import * as controller from "./homework.controller";
import { createHomeworkSchema, updateHomeworkSchema } from "./homework.validation";

const router = Router();

router.get("/", authenticate, controller.list);
router.get("/:id", authenticate, controller.get);
router.post("/", authenticate, controller.requireCreateRole, validateBody(createHomeworkSchema), controller.create);
router.put("/:id", authenticate, controller.requireEditAccess, validateBody(updateHomeworkSchema), controller.update);
router.delete("/:id", authenticate, controller.remove);

export default router;
