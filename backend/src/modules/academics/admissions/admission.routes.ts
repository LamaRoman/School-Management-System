import { Router } from "express";
import { validateBody } from "../../../middleware/validate";
import { authenticate, authorize } from "../../auth/auth";
import * as placement from "./placement.controller";
import * as controller from "./admission.controller";
import {
  createAdmissionSchema, enrollAdmissionSchema, reviewAdmissionSchema, updateAdmissionSchema,
} from "./admission.validation";

const router = Router();
const admissionsAccess = authorize("ADMIN", "ACCOUNTANT");

router.get("/search-students", authenticate, admissionsAccess, placement.search);
router.get("/placements", authenticate, admissionsAccess, placement.authorizePlacement, placement.list);
router.get("/placements/rolls", authenticate, admissionsAccess, placement.authorizePlacement, placement.rolls);
router.post("/placements/transfer", authenticate, admissionsAccess, placement.authorizePlacement, validateBody(placement.transferPlacementSchema), placement.transferStudent);
router.post("/placements/returning", authenticate, admissionsAccess, placement.authorizePlacement, validateBody(placement.returningPlacementSchema), placement.enrollReturning);

router.get("/", authenticate, admissionsAccess, controller.list);
router.get("/:id", authenticate, admissionsAccess, controller.get);
router.post("/", authenticate, admissionsAccess, validateBody(createAdmissionSchema), controller.create);
router.put("/:id", authenticate, admissionsAccess, controller.requireAdmissionAccess, validateBody(updateAdmissionSchema), controller.update);
router.post("/:id/approve", authenticate, admissionsAccess, controller.requireSchoolContext, validateBody(reviewAdmissionSchema), controller.approve);
router.post("/:id/reject", authenticate, admissionsAccess, controller.requireSchoolContext, validateBody(reviewAdmissionSchema), controller.reject);
router.post("/:id/enroll", authenticate, admissionsAccess, controller.requireSchoolContext, validateBody(enrollAdmissionSchema), controller.enroll);
router.delete("/:id", authenticate, admissionsAccess, controller.remove);

export default router;
