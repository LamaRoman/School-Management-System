ALTER TABLE "fee_payments" ADD COLUMN "received_from" TEXT;
CREATE INDEX "fee_payments_academic_year_id_receipt_number_idx"
  ON "fee_payments"("academic_year_id", "receipt_number");
