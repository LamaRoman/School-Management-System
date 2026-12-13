ALTER TABLE "fee_payments" ADD COLUMN "recognition_journal_id" TEXT;
ALTER TABLE "accounting_ledgers" ADD COLUMN "fee_income_category_id" TEXT;

CREATE INDEX "fee_payments_recognition_period_idx"
  ON "fee_payments"("academic_year_id", "paid_month", "recognition_journal_id");
CREATE UNIQUE INDEX "accounting_ledgers_school_id_fee_income_category_id_key"
  ON "accounting_ledgers"("school_id", "fee_income_category_id");

ALTER TABLE "fee_payments" ADD CONSTRAINT "fee_payments_recognition_journal_id_fkey"
  FOREIGN KEY ("recognition_journal_id") REFERENCES "accounting_journals"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "accounting_ledgers" ADD CONSTRAINT "accounting_ledgers_fee_income_category_id_fkey"
  FOREIGN KEY ("fee_income_category_id") REFERENCES "fee_categories"("id") ON DELETE SET NULL ON UPDATE CASCADE;
