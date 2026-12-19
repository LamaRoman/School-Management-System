import { Router } from "express";
import { getPublic } from "./announcement.controller";
import { publicCache } from "./publicCache.middleware";

const router = Router();

// School identifiers can be internal IDs or case-insensitive school codes.
router.get("/:identifier", publicCache, getPublic);

export default router;
