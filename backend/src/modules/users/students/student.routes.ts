import { Router } from "express";
import { validateBody } from "../../../middleware/validate";
import { authenticate, authorize } from "../../auth/auth";
import * as controller from "./student.controller";
import {
  assignRollsSchema, bulkStudentsSchema, createStudentSchema, optionalSubjectsSchema,
  permanentDeleteSchema, updateStudentSchema,
} from "./student.validation";

const router = Router();
const admin = authorize("ADMIN");
const accountant = authorize("ACCOUNTANT");

router.get("/", authenticate, controller.list);
router.get("/:id", authenticate, controller.get);
router.get("/:id/optional-subjects", authenticate, controller.listOptionalSubjects);
router.put("/:id/optional-subjects", authenticate, admin, controller.requireStudentAccess, validateBody(optionalSubjectsSchema), controller.replaceOptionalSubjects);
router.post("/", authenticate, admin, controller.requireSchoolContext, validateBody(createStudentSchema), controller.create);
router.post("/bulk", authenticate, admin, controller.requireSchoolContext, validateBody(bulkStudentsSchema), controller.createBulk);
router.put("/:id", authenticate, controller.requireStudentAccess, validateBody(updateStudentSchema), controller.update);
router.post("/assign-rolls", authenticate, controller.requireSchoolContext, validateBody(assignRollsSchema), controller.assignRolls);
router.delete("/:id", authenticate, accountant, controller.requireStudentAccess, controller.deactivate);
router.post("/:id/reactivate", authenticate, accountant, controller.requireStudentAccess, controller.reactivate);
router.get("/:id/delete-impact", authenticate, accountant, controller.requireStudentAccess, controller.getDeleteImpact);
router.delete("/:id/permanent", authenticate, accountant, controller.requireStudentAccess, validateBody(permanentDeleteSchema), controller.remove);

export default router;
