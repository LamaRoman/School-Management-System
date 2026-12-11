CREATE TABLE "bank_reconciliation_matches" (
    "id" TEXT NOT NULL,
    "school_id" TEXT NOT NULL,
    "bank_ledger_id" TEXT NOT NULL,
    "journal_id" TEXT NOT NULL,
    "statement_date" TEXT NOT NULL,
    "statement_reference" TEXT NOT NULL,
    "amount" DECIMAL(16,2) NOT NULL,
    "matched_by_id" TEXT,
    "matched_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "bank_reconciliation_matches_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "bank_reconciliation_matches_positive_amount" CHECK ("amount" > 0)
);

CREATE UNIQUE INDEX "bank_reconciliation_matches_school_id_journal_id_key"
    ON "bank_reconciliation_matches"("school_id", "journal_id");
CREATE UNIQUE INDEX "bank_reconciliation_matches_statement_key"
    ON "bank_reconciliation_matches"("school_id", "bank_ledger_id", "statement_reference");
CREATE INDEX "bank_reconciliation_matches_school_id_matched_at_id_idx"
    ON "bank_reconciliation_matches"("school_id", "matched_at", "id");

ALTER TABLE "bank_reconciliation_matches"
    ADD CONSTRAINT "bank_reconciliation_matches_school_id_fkey"
    FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "bank_reconciliation_matches"
    ADD CONSTRAINT "bank_reconciliation_matches_school_id_bank_ledger_id_fkey"
    FOREIGN KEY ("school_id", "bank_ledger_id") REFERENCES "accounting_ledgers"("school_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;
ALTER TABLE "bank_reconciliation_matches"
    ADD CONSTRAINT "bank_reconciliation_matches_school_id_journal_id_fkey"
    FOREIGN KEY ("school_id", "journal_id") REFERENCES "accounting_journals"("school_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;
ALTER TABLE "bank_reconciliation_matches"
    ADD CONSTRAINT "bank_reconciliation_matches_matched_by_id_fkey"
    FOREIGN KEY ("matched_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
