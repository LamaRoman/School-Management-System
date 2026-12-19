-- AlterTable
ALTER TABLE "stock_documents" ADD COLUMN     "evidence" BYTEA,
ADD COLUMN     "evidence_type" TEXT,
ADD COLUMN     "party_pan" TEXT;

-- AlterTable
ALTER TABLE "stock_document_lines" ADD COLUMN     "discount" DECIMAL(16,2);

