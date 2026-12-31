-- Internally managed student stock charges reuse the existing one-time fee ledger.
ALTER TYPE "InventoryLedgerRole" ADD VALUE 'STUDENT_STOCK_RECEIVABLE';
ALTER TABLE "fee_categories" ADD COLUMN "stock_label" TEXT;
ALTER TABLE "stock_document_lines" ADD COLUMN "student_fee_assignment_id" TEXT;
CREATE UNIQUE INDEX "stock_document_lines_student_fee_assignment_id_key" ON "stock_document_lines"("student_fee_assignment_id");
ALTER TABLE "stock_document_lines" ADD CONSTRAINT "stock_document_lines_student_fee_assignment_id_fkey"
  FOREIGN KEY ("student_fee_assignment_id") REFERENCES "student_fee_assignments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "fee_payments" ADD COLUMN "stock_settlement_journal_id" TEXT;
CREATE INDEX "fee_payments_stock_settlement_journal_id_idx" ON "fee_payments"("stock_settlement_journal_id");
ALTER TABLE "fee_payments" ADD CONSTRAINT "fee_payments_stock_settlement_journal_id_fkey"
  FOREIGN KEY ("stock_settlement_journal_id") REFERENCES "accounting_journals"("id") ON DELETE SET NULL ON UPDATE CASCADE;
