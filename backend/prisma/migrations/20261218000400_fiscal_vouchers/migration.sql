-- AlterTable
ALTER TABLE "accounting_journals" ADD COLUMN     "fiscal_ref" TEXT,
ADD COLUMN     "settled_document_id" TEXT;

-- CreateIndex
CREATE INDEX "accounting_journals_settled_document_id_idx" ON "accounting_journals"("settled_document_id");

-- CreateIndex
CREATE UNIQUE INDEX "accounting_journals_school_id_fiscal_ref_key" ON "accounting_journals"("school_id", "fiscal_ref");

-- AddForeignKey
ALTER TABLE "accounting_journals" ADD CONSTRAINT "accounting_journals_settled_document_id_fkey" FOREIGN KEY ("settled_document_id") REFERENCES "stock_documents"("id") ON DELETE SET NULL ON UPDATE CASCADE;

