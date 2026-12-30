import { Router } from "express";
import { validateBody } from "../../../middleware/validate";
import { authenticate, authorize } from "../../auth/auth";
import * as placement from "../admissions/placement.controller";
import * as controller from "./promotion.controller";
import { copyStructureSchema, promoteStudentsSchema } from "./promotion.validation";

const router = Router();
const admin = authorize("ADMIN");

router.post("/transfer", authenticate, authorize("ADMIN", "ACCOUNTANT"), placement.authorizePlacement, validateBody(placement.transferPlacementSchema), placement.transferStudent);
router.get("/transfer-rolls", authenticate, authorize("ADMIN", "ACCOUNTANT"), placement.authorizePlacement, placement.oldRolls);
router.post("/copy-structure", authenticate, admin, validateBody(copyStructureSchema), controller.copyStructure);
router.get("/students", authenticate, admin, controller.listStudents);
router.post("/promote", authenticate, admin, validateBody(promoteStudentsSchema), controller.promote);

export default router;
