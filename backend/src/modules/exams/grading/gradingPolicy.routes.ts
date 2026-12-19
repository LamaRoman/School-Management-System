import { Router } from "express";
import { authenticate, authorize } from "../../auth/auth";
import { validateBody } from "../../../middleware/validate";
import * as validation from "./gradingPolicy.validation";
import * as controller from "./gradingPolicy.controller";

const router = Router();

router.get("/scale", authenticate, controller.scale);
router.get("/", authenticate, controller.list);
router.post("/bulk", authenticate, authorize("ADMIN"), validateBody(validation.saveSchema), controller.save);

export default router;
