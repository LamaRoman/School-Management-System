import { Router } from "express";
import { passwordLimiter, staffEmailLimiter } from "../../middleware/rateLimit";
import { validateBody } from "../../middleware/validate";
import { authenticate, authenticateStaffAccount, authorize } from "./auth";
import * as controller from "./auth.controller";
import { activateStaffEmailSchema, changePasswordSchema, forgotStaffPasswordSchema, loginSchema, resetStaffPasswordSchema } from "./auth.validation";

export { REFRESH_GRACE_MS } from "./auth.config";

const router = Router();

router.post("/login", validateBody(loginSchema), controller.login);
router.post("/refresh", controller.refresh);
router.post("/staff/activation/resend", authenticateStaffAccount, authorize("TEACHER", "ACCOUNTANT"), staffEmailLimiter, controller.resendActivation);
router.post("/staff/activation", staffEmailLimiter, validateBody(activateStaffEmailSchema), controller.activateEmail);
router.post("/staff/forgot-password", staffEmailLimiter, validateBody(forgotStaffPasswordSchema), controller.forgotPassword);
router.post("/staff/reset-password", staffEmailLimiter, validateBody(resetStaffPasswordSchema), controller.resetPassword);
router.post("/staff/setup", staffEmailLimiter, validateBody(resetStaffPasswordSchema), controller.completeStaffSetup);
router.get("/me", authenticateStaffAccount, controller.getProfile);
router.post("/change-password", authenticate, passwordLimiter, validateBody(changePasswordSchema), controller.changePassword);
router.post("/logout", authenticateStaffAccount, controller.logout);

export default router;
