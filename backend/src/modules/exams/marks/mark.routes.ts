import { Router } from "express";
import { authenticate, authorize } from "../../auth/auth";
import { validateBody } from "../../../middleware/validate";
import * as validation from "./mark.validation";
import * as controller from "./mark.controller";

const router = Router();

router.get("/", authenticate, authorize("ADMIN", "TEACHER"), controller.list);
router.post("/bulk", authenticate, authorize("ADMIN", "TEACHER"), validateBody(validation.saveSchema), controller.save);

export default router;
