import { Router } from "express";
import { authenticate, authorize } from "../../auth/auth";
import { validateBody } from "../../../middleware/validate";
import * as validation from "./examRoutine.validation";
import * as controller from "./examRoutine.controller";

const router = Router();

router.get("/", authenticate, controller.list);
router.post("/", authenticate, authorize("ADMIN"), validateBody(validation.createSchema), controller.create);
router.post("/bulk", authenticate, authorize("ADMIN"), validateBody(validation.createBulkSchema), controller.createBulk);
router.put("/:id", authenticate, authorize("ADMIN"), validateBody(validation.updateSchema), controller.update);
router.delete("/:id", authenticate, authorize("ADMIN"), controller.remove);
router.post("/copy", authenticate, authorize("ADMIN"), validateBody(validation.copySchema), controller.copy);

export default router;
