ALTER TABLE "fee_payments"
  ADD COLUMN "correction_date" TEXT,
  ADD COLUMN "receipt_category_name" TEXT,
  ADD COLUMN "receipt_student" JSONB,
  ADD COLUMN "receipt_school" JSONB;

-- Existing payments have no historical print snapshot. Preserve the values on file at migration time.
UPDATE "fee_payments" AS payment
SET "receipt_category_name" = category.name,
    "receipt_student" = jsonb_build_object(
      'name', student.name, 'className', grade.name, 'section', section.name, 'rollNo', student.roll_no
    ),
    "receipt_school" = jsonb_build_object(
      'name', school.name, 'nameNp', school.name_np, 'address', school.address, 'phone', school.phone
    )
FROM "students" student
JOIN "sections" section ON section.id = student.section_id
JOIN "grades" grade ON grade.id = section.grade_id,
"fee_categories" category, "academic_years" year
JOIN "schools" school ON school.id = year.school_id
WHERE student.id = payment.student_id
  AND category.id = payment.fee_category_id
  AND year.id = payment.academic_year_id
  AND payment.receipt_number IS NOT NULL;

UPDATE "fee_payments" AS payment
SET "correction_date" = journal.posting_date
FROM "academic_years" AS year, "accounting_journals" AS journal
WHERE year.id = payment.academic_year_id
  AND journal.school_id = year.school_id
  AND journal.request_key = 'school-fee-reversal:' || payment.id
  AND payment.deleted_at IS NOT NULL;

CREATE INDEX "fee_payments_academic_year_id_correction_date_idx"
  ON "fee_payments"("academic_year_id", "correction_date");

ALTER TABLE "fee_payments"
  DROP CONSTRAINT "fee_payments_student_id_fkey",
  DROP CONSTRAINT "fee_payments_fee_category_id_fkey",
  DROP CONSTRAINT "fee_payments_academic_year_id_fkey",
  ADD CONSTRAINT "fee_payments_student_id_fkey"
    FOREIGN KEY ("student_id") REFERENCES "students"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "fee_payments_fee_category_id_fkey"
    FOREIGN KEY ("fee_category_id") REFERENCES "fee_categories"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "fee_payments_academic_year_id_fkey"
    FOREIGN KEY ("academic_year_id") REFERENCES "academic_years"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
