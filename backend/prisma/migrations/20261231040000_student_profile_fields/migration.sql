-- Optional, separate student profile fields. Existing student IDs and guardian phones are unchanged.
ALTER TABLE "students"
  ADD COLUMN "father_phone" TEXT,
  ADD COLUMN "mother_phone" TEXT,
  ADD COLUMN "father_occupation" TEXT,
  ADD COLUMN "mother_occupation" TEXT,
  ADD COLUMN "food_allergy" TEXT,
  ADD COLUMN "government_student_id" TEXT,
  ADD COLUMN "parent_email" TEXT,
  ADD COLUMN "transportation_required" BOOLEAN,
  ADD COLUMN "medical_condition" TEXT,
  ADD COLUMN "medical_details" TEXT;

ALTER TABLE "admissions"
  ADD COLUMN "father_phone" TEXT,
  ADD COLUMN "mother_phone" TEXT,
  ADD COLUMN "father_occupation" TEXT,
  ADD COLUMN "mother_occupation" TEXT,
  ADD COLUMN "food_allergy" TEXT,
  ADD COLUMN "government_student_id" TEXT,
  ADD COLUMN "parent_email" TEXT,
  ADD COLUMN "transportation_required" BOOLEAN,
  ADD COLUMN "medical_condition" TEXT,
  ADD COLUMN "medical_details" TEXT;
