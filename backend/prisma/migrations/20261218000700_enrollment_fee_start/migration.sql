-- CreateTable
CREATE TABLE "student_fee_starts" (
    "student_id" TEXT NOT NULL,
    "academic_year_id" TEXT NOT NULL,
    "month" INTEGER NOT NULL CHECK ("month" BETWEEN 1 AND 12),

    CONSTRAINT "student_fee_starts_pkey" PRIMARY KEY ("student_id","academic_year_id")
);

-- CreateIndex
CREATE INDEX "student_fee_starts_academic_year_id_idx" ON "student_fee_starts"("academic_year_id");

-- AddForeignKey
ALTER TABLE "student_fee_starts" ADD CONSTRAINT "student_fee_starts_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "students"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "student_fee_starts" ADD CONSTRAINT "student_fee_starts_academic_year_id_fkey" FOREIGN KEY ("academic_year_id") REFERENCES "academic_years"("id") ON DELETE CASCADE ON UPDATE CASCADE;

