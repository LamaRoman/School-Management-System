ALTER TABLE "stock_documents" ADD COLUMN "party_name" TEXT;
ALTER TABLE "stock_document_lines" ADD COLUMN "item_name" TEXT;

CREATE INDEX "stock_documents_school_id_party_ledger_id_idx" ON "stock_documents"("school_id", "party_ledger_id");
CREATE INDEX "stock_document_lines_school_id_item_id_idx" ON "stock_document_lines"("school_id", "item_id");
