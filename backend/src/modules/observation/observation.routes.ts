import { Router } from "express";
import { validateBody } from "../../middleware/validate";
import { authenticate, authorize } from "../auth/auth";
import * as controller from "./observation.controller";
import {
  bulkCategoriesSchema, createCategorySchema, saveResultsSchema, updateCategorySchema,
} from "./observation.validation";

const router = Router();
const admin = authorize("ADMIN");
const canGrade = authorize("ADMIN", "TEACHER");
const checkSchool = controller.requireSchoolContext;

router.get("/categories", authenticate, controller.listCategories);
router.post("/categories", authenticate, admin, checkSchool, validateBody(createCategorySchema), controller.createCategory);
router.post("/categories/bulk", authenticate, admin, checkSchool, validateBody(bulkCategoriesSchema), controller.createCategories);
router.put("/categories/:id", authenticate, admin, controller.requireCategoryAccess, validateBody(updateCategorySchema), controller.updateCategory);
router.delete("/categories/:id", authenticate, admin, controller.deactivateCategory);
router.get("/results", authenticate, controller.listResults);
router.post("/results/bulk", authenticate, canGrade, checkSchool, validateBody(saveResultsSchema), controller.saveResults);
router.get("/student/:studentId/:examTypeId", authenticate, controller.getStudentResults);

export default router;
