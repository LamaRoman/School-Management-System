import { Router } from "express";
import { validateBody } from "../../../middleware/validate";
import { authenticate, authorize } from "../../auth/auth";
import * as controller from "./promotion.controller";
import { copyStructureSchema, promoteStudentsSchema, transferStudentSchema } from "./promotion.validation";

const router = Router();
const admin = authorize("ADMIN");

router.post("/transfer", authenticate, admin, validateBody(transferStudentSchema), controller.transfer);
router.get("/transfer-rolls", authenticate, admin, controller.transferRolls);
router.post("/copy-structure", authenticate, admin, validateBody(copyStructureSchema), controller.copyStructure);
router.get("/students", authenticate, admin, controller.listStudents);
router.post("/promote", authenticate, admin, validateBody(promoteStudentsSchema), controller.promote);

export default router;
