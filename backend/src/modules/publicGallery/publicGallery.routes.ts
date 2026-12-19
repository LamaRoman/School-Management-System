import { Router } from "express";
import { listPublic } from "../communications/gallery.controller";
import { publicCache } from "../communications/publicCache.middleware";

const router = Router();

// School identifiers can be internal IDs or case-insensitive school codes.
router.get("/:identifier", publicCache, listPublic);

export default router;
