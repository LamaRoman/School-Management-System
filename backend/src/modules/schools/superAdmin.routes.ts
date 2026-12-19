import { Router } from "express";
import { validateBody } from "../../middleware/validate";
import { authenticate, authorize } from "../auth/auth";
import { uploadSchoolLogo } from "./schoolLogo.middleware";
import * as controller from "./superAdmin.controller";
import { addAdminSchema, createSchoolSchema, deleteSchoolSchema, updateSchoolSchema } from "./superAdmin.validation";

const router = Router();
router.use(authenticate, authorize("SUPER_ADMIN"));

router.get("/schools", controller.listSchools);
router.get("/schools/:id", controller.getSchool);
router.post("/schools", validateBody(createSchoolSchema), controller.createSchool);
router.put("/schools/:id", validateBody(updateSchoolSchema), controller.updateSchool);
router.post("/schools/:id/logo", uploadSchoolLogo, controller.uploadLogo);
router.delete("/schools/:id/logo", controller.removeLogo);
router.delete("/schools/:id", validateBody(deleteSchoolSchema), controller.deleteSchool);
router.get("/schools/:id/admins", controller.listAdmins);
router.post("/schools/:id/admins", validateBody(addAdminSchema), controller.addAdmin);
router.get("/stats", controller.stats);

export default router;
