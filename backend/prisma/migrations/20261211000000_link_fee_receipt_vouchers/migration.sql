-- CreateEnum
CREATE TYPE "FeeLedgerRole" AS ENUM ('CASH', 'BANK', 'DEPOSITS_IN_TRANSIT', 'RECEIPTS_CLEARING');

-- AlterTable
ALTER TABLE "accounting_ledgers" ADD COLUMN     "fee_role" "FeeLedgerRole";

-- AlterTable
ALTER TABLE "accounting_journals" ADD COLUMN     "fee_receipt_number" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "accounting_ledgers_school_id_fee_role_key" ON "accounting_ledgers"("school_id", "fee_role");

-- CreateIndex
CREATE UNIQUE INDEX "accounting_journals_school_id_fee_receipt_number_key" ON "accounting_journals"("school_id", "fee_receipt_number");
