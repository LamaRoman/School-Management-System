import { Router } from "express";
import { validateBody } from "../../../middleware/validate";
import { authenticate } from "../../auth/auth";
import * as controller from "./notice.controller";
import { createNoticeSchema, updateNoticeSchema } from "./notice.validation";

const router = Router();

router.get("/", authenticate, controller.list);
router.get("/:id", authenticate, controller.get);
router.post("/", authenticate, controller.requireCreateAccess, validateBody(createNoticeSchema), controller.create);
router.put("/:id", authenticate, controller.requireEditAccess, validateBody(updateNoticeSchema), controller.update);
router.delete("/:id", authenticate, controller.remove);

export default router;
