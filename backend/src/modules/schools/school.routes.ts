import { Router } from "express";
import { validateBody } from "../../middleware/validate";
import { authenticate, authorize } from "../auth/auth";
import * as controller from "./school.controller";
import { current as subscriptionCurrent } from "../subscriptions/subscription.controller";
import { schoolSchema, weekSchema } from "./school.validation";
import { uploadSchoolLogo } from "./schoolLogo.middleware";

const router = Router();
const admin = authorize("ADMIN");
const checkSchool = controller.requireSchoolContext;

router.get("/", authenticate, controller.get);
router.get("/subscription", authenticate, subscriptionCurrent);
router.put("/", authenticate, admin, checkSchool, validateBody(schoolSchema), controller.update);
router.put("/week", authenticate, admin, checkSchool, validateBody(weekSchema), controller.updateWeek);
router.post("/logo", authenticate, admin, uploadSchoolLogo, controller.uploadLogo);
router.delete("/logo", authenticate, admin, controller.removeLogo);

export default router;
