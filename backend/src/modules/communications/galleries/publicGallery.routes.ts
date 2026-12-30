import { Router } from "express";
import { listPublic, publicImage } from "./gallery.controller";
import { publicCache } from "../website/publicCache.middleware";

const router = Router();

// School identifiers can be internal IDs or case-insensitive school codes.
router.get("/:identifier/:id/image", publicImage);
router.get("/:identifier", publicCache, listPublic);

export default router;
