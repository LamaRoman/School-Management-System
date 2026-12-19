import { Router } from "express";
import { validateBody } from "../../../middleware/validate";
import { authenticate, authorize } from "../../auth/auth";
import * as controller from "./announcement.controller";
import { toggleAnnouncementSchema } from "./announcement.validation";
import { uploadAnnouncement } from "../mediaUpload.middleware";

const router = Router();
const admin = authorize("ADMIN");

router.get("/", authenticate, controller.list);
router.post("/", authenticate, admin, uploadAnnouncement, controller.create);
router.patch("/:id", authenticate, admin, controller.requireSchoolContext, validateBody(toggleAnnouncementSchema), controller.toggle);
router.delete("/:id", authenticate, admin, controller.remove);

export default router;
