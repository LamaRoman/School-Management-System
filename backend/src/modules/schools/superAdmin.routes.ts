import { Router } from "express";
import { validateBody } from "../../middleware/validate";
import { authenticate, authorize } from "../auth/auth";
import { passwordLimiter } from "../../middleware/rateLimit";
import { uploadSchoolLogo } from "./schoolLogo.middleware";
import * as controller from "./superAdmin.controller";
import * as subscription from "../subscriptions/subscription.controller";
import { history as subscriptionReminderHistory } from "../subscriptions/subscriptionReminders.history";
import { addAdminSchema, createSchoolSchema, deleteSchoolSchema, cancelSchoolDeletionSchema, deleteSchoolNowSchema, resetAdminPasswordSchema, updateSchoolAccessSchema, updateSchoolSchema } from "./superAdmin.validation";

const router = Router();
router.use(authenticate, authorize("SUPER_ADMIN"));

router.get("/subscriptions/config", subscription.configs);
router.put("/subscriptions/config/:plan", subscription.saveConfig);
router.get("/schools/:id/subscription", subscription.detail);
router.get("/schools/:id/subscription/reminders", subscriptionReminderHistory);
router.put("/schools/:id/subscription", subscription.update);
router.get("/schools", controller.listSchools);
router.get("/schools/:id", controller.getSchool);
router.post("/schools", validateBody(createSchoolSchema), controller.createSchool);
router.put("/schools/:id", validateBody(updateSchoolSchema), controller.updateSchool);
router.patch("/schools/:id/access", validateBody(updateSchoolAccessSchema), controller.updateSchoolAccess);
router.post("/schools/:id/logo", uploadSchoolLogo, controller.uploadLogo);
router.delete("/schools/:id/logo", controller.removeLogo);
router.delete("/schools/:id", validateBody(deleteSchoolSchema), controller.deleteSchool);
router.post("/schools/:id/deletion/cancel", validateBody(cancelSchoolDeletionSchema), controller.cancelDeletion);
router.delete("/schools/:id/deletion/now", validateBody(deleteSchoolNowSchema), controller.deleteImmediately);
router.get("/schools/:id/admins", controller.listAdmins);
router.post("/schools/:id/admins", validateBody(addAdminSchema), controller.addAdmin);
router.put("/schools/:id/admins/:userId/reset-password", passwordLimiter, validateBody(resetAdminPasswordSchema), controller.resetAdminPassword);
router.get("/stats", controller.stats);

export default router;
