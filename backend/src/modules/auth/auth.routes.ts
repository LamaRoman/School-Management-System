import { Router } from "express";
import { passwordLimiter } from "../../middleware/rateLimit";
import { validateBody } from "../../middleware/validate";
import { authenticate } from "./auth";
import * as controller from "./auth.controller";
import { changePasswordSchema, loginSchema } from "./auth.validation";

export { REFRESH_GRACE_MS } from "./auth.config";

const router = Router();

router.post("/login", validateBody(loginSchema), controller.login);
router.post("/refresh", controller.refresh);
router.get("/me", authenticate, controller.getProfile);
router.post("/change-password", authenticate, passwordLimiter, validateBody(changePasswordSchema), controller.changePassword);
router.post("/logout", authenticate, controller.logout);

export default router;
