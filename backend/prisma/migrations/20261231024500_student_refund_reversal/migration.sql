ALTER TABLE "student_credit_entries" ADD COLUMN "reverses_refund_id" TEXT;
CREATE UNIQUE INDEX "student_credit_entries_reverses_refund_id_key" ON "student_credit_entries"("reverses_refund_id");
ALTER TABLE "student_credit_entries" ADD CONSTRAINT "student_credit_entries_reverses_refund_id_fkey"
  FOREIGN KEY ("reverses_refund_id") REFERENCES "student_credit_entries"("id") ON DELETE NO ACTION ON UPDATE CASCADE;
ALTER TABLE "student_credit_entries" DROP CONSTRAINT "student_credit_entries_kind_amount";
ALTER TABLE "student_credit_entries" ADD CONSTRAINT "student_credit_entries_kind_amount" CHECK (
    (kind IN ('RETURN','APPLICATION_REVERSAL') AND amount > 0 AND refund_method IS NULL AND reverses_refund_id IS NULL)
    OR (kind = 'APPLICATION' AND amount < 0 AND refund_method IS NULL AND reverses_refund_id IS NULL)
    OR (kind = 'REFUND' AND amount < 0 AND refund_method IS NOT NULL AND refund_method IN ('CASH','BANK') AND reverses_refund_id IS NULL)
    OR (kind = 'REFUND_REVERSAL' AND amount > 0 AND refund_method IS NOT NULL AND refund_method IN ('CASH','BANK') AND reverses_refund_id IS NOT NULL)
);
