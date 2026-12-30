import { Router } from "express";
import { validateBody } from "../../../middleware/validate";
import { authenticate, authorize } from "../../auth/auth";
import * as controller from "./academicYear.controller";
import { createAcademicYearSchema, updateAcademicYearSchema, deleteAcademicYearSchema } from "./academicYear.validation";

const router = Router();
const admin = authorize("ADMIN");

router.get("/", authenticate, controller.list);
router.get("/active", authenticate, controller.getActive);
router.get("/:id", authenticate, controller.get);
router.post("/", authenticate, admin, validateBody(createAcademicYearSchema), controller.create);
router.put("/:id", authenticate, admin, validateBody(updateAcademicYearSchema), controller.update);
router.delete("/:id", authenticate, admin, validateBody(deleteAcademicYearSchema), controller.remove);

export default router;
