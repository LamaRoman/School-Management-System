-- fee_structures already has a unique index including exam_type_id, but
-- PostgreSQL treats NULLs as distinct, so rows without an exam type were
-- not protected. This index covers that case.
CREATE UNIQUE INDEX "fee_structures_no_exam_unique"
ON "fee_structures" ("fee_category_id", "grade_id", "academic_year_id")
WHERE "exam_type_id" IS NULL;
