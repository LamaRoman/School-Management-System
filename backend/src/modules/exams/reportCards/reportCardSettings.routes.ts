import { Router } from "express";
import { authenticate, authorize } from "../../auth/auth";
import { validateBody } from "../../../middleware/validate";
import * as validation from "./reportCardSettings.validation";
import * as controller from "./reportCardSettings.controller";

const router = Router();

router.get("/", authenticate, controller.get);
router.put("/", authenticate, authorize("ADMIN"), validateBody(validation.updateSchema), controller.update);

export default router;
