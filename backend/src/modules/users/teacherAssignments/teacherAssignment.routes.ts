import { Router } from "express";
import { validateBody } from "../../../middleware/validate";
import { authenticate, authorize } from "../../auth/auth";
import * as controller from "./teacherAssignment.controller";
import { createTeacherAssignmentSchema, createClassWithSubjectsSchema, createSubjectAssignmentsSchema } from "./teacherAssignment.validation";

const router = Router();
const admin = authorize("ADMIN");

router.get("/", authenticate, controller.list);
router.get("/my", authenticate, controller.listMine);
router.post("/", authenticate, admin, validateBody(createTeacherAssignmentSchema), controller.create);
router.post("/class-with-subjects", authenticate, admin, validateBody(createClassWithSubjectsSchema), controller.create);
router.post("/subjects", authenticate, admin, validateBody(createSubjectAssignmentsSchema), controller.createSubjects);
router.delete("/:id", authenticate, admin, controller.remove);
router.post("/:id/revoke", authenticate, admin, controller.revoke);

export default router;
