import { Router } from "express";
import { authenticate, authorize } from "../../auth/auth";
import { validateBody } from "../../../middleware/validate";
import * as validation from "./seating.validation";
import * as controller from "./seating.controller";

const router = Router();

router.get("/rooms", authenticate, controller.listRooms);
router.post("/rooms", authenticate, authorize("ADMIN"), validateBody(validation.createRoomSchema), controller.createRoom);
router.put("/rooms/:id", authenticate, authorize("ADMIN"), validateBody(validation.updateRoomSchema), controller.updateRoom);
router.delete("/rooms/:id", authenticate, authorize("ADMIN"), controller.deactivateRoom);
router.get("/allocations", authenticate, controller.listAllocations);
router.post("/generate", authenticate, authorize("ADMIN"), validateBody(validation.generateSchema), controller.generate);
router.delete("/allocations", authenticate, authorize("ADMIN"), controller.clearAllocations);

export default router;
