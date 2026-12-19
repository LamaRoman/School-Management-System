import { Router } from "express";
import { authenticate, authorize } from "../../auth/auth";
import { validateBody } from "../../../middleware/validate";
import * as validation from "./examType.validation";
import * as controller from "./examType.controller";

const router = Router();

router.get("/", authenticate, controller.list);
router.get("/:id", authenticate, controller.get);
router.post("/", authenticate, authorize("ADMIN"), validateBody(validation.examTypeSchema), controller.create);
router.put("/:id", authenticate, authorize("ADMIN"), controller.update);
router.delete("/:id", authenticate, authorize("ADMIN"), controller.remove);

export default router;
