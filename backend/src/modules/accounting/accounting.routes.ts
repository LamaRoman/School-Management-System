import { Router } from "express";
import { authenticate, authorize } from "../auth/auth";
import { validateBody } from "../../middleware/validate";
import * as validation from "./accounting.validation";
import * as controller from "./accounting.controller";

const router = Router();
router.use(authenticate, authorize("ADMIN", "ACCOUNTANT"));
const financeWrite = authorize("ACCOUNTANT");

router.get("/fee-recognition", controller.previewRecognition);
router.post("/fee-recognition", financeWrite, validateBody(validation.postRecognitionSchema), controller.postRecognition);
router.get("/ledgers", controller.listLedgers);
router.post("/ledgers/starter", financeWrite, controller.createStarterLedgers);
router.post("/ledgers", financeWrite, validateBody(validation.ledgerInput), controller.createLedger);
router.patch("/ledgers/:id", financeWrite, validateBody(validation.updateLedgerSchema), controller.updateLedger);
router.get("/journals", controller.listJournals);
router.get("/day-book", controller.dayBook);
router.get("/day-book/register", controller.dayBookRegister);
router.get("/financial-statements", controller.financialStatements);
router.get("/cash-flow", controller.cashFlow);
router.get("/fee-clearing", controller.feeClearing);
router.get("/bills", controller.bills);
router.get("/bills/activity", controller.billActivity);
router.get("/ledger-statement", controller.ledgerStatement);
router.get("/bank-reconciliation", controller.listBankMatches);
router.post("/bank-reconciliation", financeWrite, validateBody(validation.matchBankReceiptSchema), controller.matchBankReceipt);
router.post("/journals", financeWrite, validateBody(validation.posting), controller.postJournal);

export default router;
