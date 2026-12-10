-- CreateEnum
CREATE TYPE "LedgerGroup" AS ENUM ('CASH_IN_HAND', 'BANK_ACCOUNTS', 'CURRENT_ASSETS', 'FIXED_ASSETS', 'CURRENT_LIABILITIES', 'CAPITAL_ACCOUNT', 'DIRECT_INCOME', 'INDIRECT_INCOME', 'DIRECT_EXPENSES', 'INDIRECT_EXPENSES');

-- CreateEnum
CREATE TYPE "VoucherKind" AS ENUM ('PAYMENT', 'CONTRA', 'JOURNAL');

-- CreateTable
CREATE TABLE "accounting_ledgers" (
    "id" TEXT NOT NULL,
    "school_id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "group" "LedgerGroup" NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "accounting_ledgers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "accounting_journals" (
    "id" TEXT NOT NULL,
    "school_id" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "kind" "VoucherKind" NOT NULL,
    "posting_date" TEXT NOT NULL,
    "narration" TEXT NOT NULL,
    "request_key" TEXT NOT NULL,
    "request_hash" TEXT NOT NULL,
    "created_by_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "accounting_journals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "accounting_lines" (
    "id" TEXT NOT NULL,
    "school_id" TEXT NOT NULL,
    "journal_id" TEXT NOT NULL,
    "ledger_id" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "debit" DECIMAL(16,2) NOT NULL,
    "credit" DECIMAL(16,2) NOT NULL,

    CONSTRAINT "accounting_lines_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "accounting_ledgers_school_id_id_key" ON "accounting_ledgers"("school_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "accounting_ledgers_school_id_code_key" ON "accounting_ledgers"("school_id", "code");

-- CreateIndex
CREATE INDEX "accounting_journals_school_id_posting_date_number_idx" ON "accounting_journals"("school_id", "posting_date", "number");

-- CreateIndex
CREATE UNIQUE INDEX "accounting_journals_school_id_id_key" ON "accounting_journals"("school_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "accounting_journals_school_id_number_key" ON "accounting_journals"("school_id", "number");

-- CreateIndex
CREATE UNIQUE INDEX "accounting_journals_school_id_request_key_key" ON "accounting_journals"("school_id", "request_key");

-- CreateIndex
CREATE INDEX "accounting_lines_school_id_ledger_id_idx" ON "accounting_lines"("school_id", "ledger_id");

-- CreateIndex
CREATE UNIQUE INDEX "accounting_lines_journal_id_position_key" ON "accounting_lines"("journal_id", "position");

-- AddForeignKey
ALTER TABLE "accounting_ledgers" ADD CONSTRAINT "accounting_ledgers_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "accounting_journals" ADD CONSTRAINT "accounting_journals_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "accounting_journals" ADD CONSTRAINT "accounting_journals_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "accounting_lines" ADD CONSTRAINT "accounting_lines_school_id_journal_id_fkey" FOREIGN KEY ("school_id", "journal_id") REFERENCES "accounting_journals"("school_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "accounting_lines" ADD CONSTRAINT "accounting_lines_school_id_ledger_id_fkey" FOREIGN KEY ("school_id", "ledger_id") REFERENCES "accounting_ledgers"("school_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;


-- A line must record one positive debit or one positive credit.
ALTER TABLE "accounting_lines" ADD CONSTRAINT "accounting_line_one_side"
CHECK (("debit" > 0 AND "credit" = 0) OR ("credit" > 0 AND "debit" = 0));
