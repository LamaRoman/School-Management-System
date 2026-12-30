import { Router } from "express";
import { validateBody } from "../../../middleware/validate";
import { authenticate, authorize } from "../../auth/auth";
import * as controller from "./gallery.controller";
import { updateGallerySchema } from "./gallery.validation";
import { uploadGallery } from "../mediaUpload.middleware";

const router = Router();
const admin = authorize("ADMIN");

router.get("/", authenticate, controller.list);
router.get("/usage", authenticate, admin, controller.usage);
router.post("/", authenticate, admin, uploadGallery, controller.upload);
router.patch("/:id", authenticate, admin, controller.requireSchoolContext, validateBody(updateGallerySchema), controller.update);
router.delete("/:id", authenticate, admin, controller.remove);

export default router;
