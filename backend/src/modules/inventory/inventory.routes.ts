import { Router } from "express";
import { authenticate, authorize, requireSchoolContext } from "../auth/auth";
import { validateBody } from "../../middleware/validate";
import * as validation from "./inventory.validation";
import * as controller from "./inventory.controller";

const router = Router();
router.use(authenticate, authorize("ADMIN", "ACCOUNTANT"));
const financeWrite = authorize("ACCOUNTANT");

router.get("/catalog", controller.catalog);
router.post("/groups", financeWrite, validateBody(validation.createGroupSchema), controller.createGroup);
router.post("/categories", financeWrite, validateBody(validation.createCategorySchema), controller.createCategory);
router.post("/items", financeWrite, validateBody(validation.createItemSchema), controller.createItem);
router.patch(["/items/:id", "/items/:id/classification"], financeWrite, validateBody(validation.updateItemSchema), controller.updateItem);
router.post("/items/:id/opening-stock", financeWrite, validateBody(validation.recordOpeningSchema), controller.recordOpening);
router.post("/parties", financeWrite, validateBody(validation.createPartySchema), controller.createParty);
router.get("/documents/:id/evidence", controller.getEvidence);
router.get("/documents", controller.listDocuments);
router.get("/settlement-options", financeWrite, requireSchoolContext, controller.listSettlementOptions);
router.post(["/documents", "/documents/with-vat", "/entries"], financeWrite, validateBody(validation.postingSchema), controller.postDocument);
router.post("/documents/:id/settlements", financeWrite, requireSchoolContext,
  validateBody(validation.settleDocumentSchema), controller.settleDocument);

export default router;
