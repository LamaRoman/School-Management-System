-- CreateEnum
CREATE TYPE "InventoryLedgerRole" AS ENUM ('STOCK', 'SALES', 'COST_OF_SALES', 'PURCHASE_RETURN_VARIANCE');

-- CreateEnum
CREATE TYPE "StockDocumentKind" AS ENUM ('PURCHASE', 'SALE', 'DEBIT_NOTE', 'CREDIT_NOTE');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "VoucherKind" ADD VALUE 'PURCHASE';
ALTER TYPE "VoucherKind" ADD VALUE 'SALE';
ALTER TYPE "VoucherKind" ADD VALUE 'DEBIT_NOTE';
ALTER TYPE "VoucherKind" ADD VALUE 'CREDIT_NOTE';

-- AlterTable
ALTER TABLE "accounting_ledgers" ADD COLUMN     "inventory_role" "InventoryLedgerRole";

-- CreateTable
CREATE TABLE "stock_groups" (
    "id" TEXT NOT NULL,
    "school_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,

    CONSTRAINT "stock_groups_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_categories" (
    "id" TEXT NOT NULL,
    "school_id" TEXT NOT NULL,
    "group_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,

    CONSTRAINT "stock_categories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_items" (
    "id" TEXT NOT NULL,
    "school_id" TEXT NOT NULL,
    "category_id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "unit" TEXT NOT NULL,
    "quantity" DECIMAL(16,3) NOT NULL DEFAULT 0,
    "stock_value" DECIMAL(16,2) NOT NULL DEFAULT 0,

    CONSTRAINT "stock_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_documents" (
    "id" TEXT NOT NULL,
    "school_id" TEXT NOT NULL,
    "journal_id" TEXT NOT NULL,
    "party_ledger_id" TEXT NOT NULL,
    "original_id" TEXT,
    "kind" "StockDocumentKind" NOT NULL,
    "external_ref" TEXT,
    "total" DECIMAL(16,2) NOT NULL,

    CONSTRAINT "stock_documents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_document_lines" (
    "id" TEXT NOT NULL,
    "school_id" TEXT NOT NULL,
    "document_id" TEXT NOT NULL,
    "item_id" TEXT NOT NULL,
    "original_line_id" TEXT,
    "position" INTEGER NOT NULL,
    "quantity" DECIMAL(16,3) NOT NULL,
    "unit_price" DECIMAL(16,2) NOT NULL,
    "amount" DECIMAL(16,2) NOT NULL,
    "cost" DECIMAL(16,2) NOT NULL,

    CONSTRAINT "stock_document_lines_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "stock_groups_school_id_id_key" ON "stock_groups"("school_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "stock_groups_school_id_name_key" ON "stock_groups"("school_id", "name");

-- CreateIndex
CREATE UNIQUE INDEX "stock_categories_school_id_id_key" ON "stock_categories"("school_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "stock_categories_school_id_group_id_name_key" ON "stock_categories"("school_id", "group_id", "name");

-- CreateIndex
CREATE INDEX "stock_items_school_id_category_id_idx" ON "stock_items"("school_id", "category_id");

-- CreateIndex
CREATE UNIQUE INDEX "stock_items_school_id_id_key" ON "stock_items"("school_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "stock_items_school_id_code_key" ON "stock_items"("school_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "stock_documents_journal_id_key" ON "stock_documents"("journal_id");

-- CreateIndex
CREATE INDEX "stock_documents_school_id_kind_idx" ON "stock_documents"("school_id", "kind");

-- CreateIndex
CREATE INDEX "stock_documents_school_id_original_id_idx" ON "stock_documents"("school_id", "original_id");

-- CreateIndex
CREATE UNIQUE INDEX "stock_documents_school_id_id_key" ON "stock_documents"("school_id", "id");

-- CreateIndex
CREATE INDEX "stock_document_lines_school_id_original_line_id_idx" ON "stock_document_lines"("school_id", "original_line_id");

-- CreateIndex
CREATE UNIQUE INDEX "stock_document_lines_school_id_id_key" ON "stock_document_lines"("school_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "stock_document_lines_document_id_position_key" ON "stock_document_lines"("document_id", "position");

-- CreateIndex
CREATE UNIQUE INDEX "accounting_ledgers_school_id_inventory_role_key" ON "accounting_ledgers"("school_id", "inventory_role");

-- AddForeignKey
ALTER TABLE "stock_groups" ADD CONSTRAINT "stock_groups_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_categories" ADD CONSTRAINT "stock_categories_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_categories" ADD CONSTRAINT "stock_categories_school_id_group_id_fkey" FOREIGN KEY ("school_id", "group_id") REFERENCES "stock_groups"("school_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_items" ADD CONSTRAINT "stock_items_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_items" ADD CONSTRAINT "stock_items_school_id_category_id_fkey" FOREIGN KEY ("school_id", "category_id") REFERENCES "stock_categories"("school_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_documents" ADD CONSTRAINT "stock_documents_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_documents" ADD CONSTRAINT "stock_documents_school_id_journal_id_fkey" FOREIGN KEY ("school_id", "journal_id") REFERENCES "accounting_journals"("school_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_documents" ADD CONSTRAINT "stock_documents_school_id_party_ledger_id_fkey" FOREIGN KEY ("school_id", "party_ledger_id") REFERENCES "accounting_ledgers"("school_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_documents" ADD CONSTRAINT "stock_documents_school_id_original_id_fkey" FOREIGN KEY ("school_id", "original_id") REFERENCES "stock_documents"("school_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_document_lines" ADD CONSTRAINT "stock_document_lines_school_id_document_id_fkey" FOREIGN KEY ("school_id", "document_id") REFERENCES "stock_documents"("school_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_document_lines" ADD CONSTRAINT "stock_document_lines_school_id_item_id_fkey" FOREIGN KEY ("school_id", "item_id") REFERENCES "stock_items"("school_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_document_lines" ADD CONSTRAINT "stock_document_lines_school_id_original_line_id_fkey" FOREIGN KEY ("school_id", "original_line_id") REFERENCES "stock_document_lines"("school_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;


ALTER TABLE "stock_items" ADD CONSTRAINT "stock_nonnegative"
CHECK ("quantity" >= 0 AND "stock_value" >= 0 AND ("quantity" <> 0 OR "stock_value" = 0));

ALTER TABLE "stock_document_lines" ADD CONSTRAINT "stock_document_line_amounts"
CHECK ("quantity" > 0 AND "unit_price" > 0 AND "amount" >= 0 AND "cost" >= 0);
