import { Router } from "express";
import { publicCache } from "../communications/publicOrigins.service";
import { listPublic } from "./calendar.controller";

const router = Router();

router.get("/:identifier", publicCache, listPublic);

export default router;
