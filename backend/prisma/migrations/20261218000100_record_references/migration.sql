-- AlterTable
ALTER TABLE "fee_payments" ADD COLUMN     "external_receipt" TEXT,
ADD COLUMN     "notice_id" TEXT;

-- AlterTable
ALTER TABLE "stock_documents" ADD COLUMN     "document_date" TEXT,
ADD COLUMN     "missing_ref_reason" TEXT;

-- CreateTable
CREATE TABLE "fee_notices" (
    "id" TEXT NOT NULL,
    "school_id" TEXT NOT NULL,
    "academic_year_id" TEXT NOT NULL,
    "student_id" TEXT NOT NULL,
    "month" TEXT NOT NULL,
    "sequence" INTEGER NOT NULL,
    "reference" TEXT NOT NULL,
    "issued_by" TEXT NOT NULL,
    "issued_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "snapshot" JSONB NOT NULL,

    CONSTRAINT "fee_notices_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "fee_notices_student_id_academic_year_id_idx" ON "fee_notices"("student_id", "academic_year_id");

-- CreateIndex
CREATE UNIQUE INDEX "fee_notices_school_id_reference_key" ON "fee_notices"("school_id", "reference");

-- CreateIndex
CREATE UNIQUE INDEX "fee_notices_school_id_academic_year_id_month_sequence_key" ON "fee_notices"("school_id", "academic_year_id", "month", "sequence");

-- CreateIndex
CREATE UNIQUE INDEX "fee_notices_school_id_academic_year_id_month_student_id_key" ON "fee_notices"("school_id", "academic_year_id", "month", "student_id");

-- CreateIndex
CREATE INDEX "fee_payments_notice_id_idx" ON "fee_payments"("notice_id");

-- CreateIndex
CREATE INDEX "stock_documents_school_id_external_ref_idx" ON "stock_documents"("school_id", "external_ref");

-- AddForeignKey
ALTER TABLE "fee_notices" ADD CONSTRAINT "fee_notices_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fee_notices" ADD CONSTRAINT "fee_notices_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "students"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fee_notices" ADD CONSTRAINT "fee_notices_academic_year_id_fkey" FOREIGN KEY ("academic_year_id") REFERENCES "academic_years"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fee_payments" ADD CONSTRAINT "fee_payments_notice_id_fkey" FOREIGN KEY ("notice_id") REFERENCES "fee_notices"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

