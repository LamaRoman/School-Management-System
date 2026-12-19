-- AlterTable
ALTER TABLE "stock_documents" ADD COLUMN     "settlement_id" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "stock_documents_settlement_id_key" ON "stock_documents"("settlement_id");

-- AddForeignKey
ALTER TABLE "stock_documents" ADD CONSTRAINT "stock_documents_school_id_settlement_id_fkey" FOREIGN KEY ("school_id", "settlement_id") REFERENCES "accounting_journals"("school_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

