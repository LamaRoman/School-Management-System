ALTER TABLE "users" ADD COLUMN "parent_portal_enabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "schools" ADD COLUMN "parent_bank_qr" TEXT, ADD COLUMN "parent_bank_label" TEXT;
CREATE TABLE "parent_portal_config" ("id" INTEGER PRIMARY KEY DEFAULT 1 CHECK ("id"=1), "receipt_max_kb" INTEGER NOT NULL DEFAULT 20 CHECK ("receipt_max_kb" BETWEEN 5 AND 1024));
CREATE TABLE "parent_payment_proofs" (
"id" TEXT PRIMARY KEY, "school_id" TEXT NOT NULL REFERENCES "schools"("id") ON DELETE CASCADE,
"parent_id" TEXT NOT NULL REFERENCES "users"("id") ON DELETE RESTRICT,
"student_id" TEXT NOT NULL REFERENCES "students"("id") ON DELETE RESTRICT,
"academic_year_id" TEXT NOT NULL REFERENCES "academic_years"("id") ON DELETE RESTRICT, "reference" TEXT NOT NULL, "reference_key" TEXT NOT NULL,
"amount" DECIMAL(12,2) NOT NULL CHECK ("amount">0), "image" TEXT NOT NULL,
"status" TEXT NOT NULL DEFAULT 'PENDING' CHECK ("status" IN ('PENDING','ACCEPTED','REJECTED')),
"receipt_number" TEXT, "reviewed_by_id" TEXT, "reviewed_at" TIMESTAMP(3), "reason" TEXT,
"created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
CONSTRAINT "parent_payment_proofs_school_id_reference_key_key" UNIQUE ("school_id","reference_key"));
CREATE INDEX "parent_payment_proofs_school_id_status_created_at_idx" ON "parent_payment_proofs" ("school_id","status","created_at");
CREATE INDEX "parent_payment_proofs_parent_id_student_id_idx" ON "parent_payment_proofs" ("parent_id","student_id");

ALTER TABLE "schools" ADD COLUMN "parent_report_fee_required" BOOLEAN NOT NULL DEFAULT false;
CREATE TABLE "parent_report_overrides" (
"school_id" TEXT NOT NULL REFERENCES "schools"("id") ON DELETE CASCADE,
"student_id" TEXT NOT NULL REFERENCES "students"("id") ON DELETE CASCADE,
"exam_type_id" TEXT NOT NULL REFERENCES "exam_types"("id") ON DELETE CASCADE,
"reason" TEXT NOT NULL, "actor_id" TEXT NOT NULL,
"created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
PRIMARY KEY ("school_id","student_id","exam_type_id"));

-- Regular runtime roles must provide the school's transaction context. Schema
-- owner remains able to perform isolated fixtures and migration maintenance.
ALTER TABLE "parent_payment_proofs" ENABLE ROW LEVEL SECURITY;
CREATE POLICY parent_proof_school_scope ON "parent_payment_proofs"
USING (school_id = NULLIF(current_setting('app.school_id',true),''))
WITH CHECK (school_id = NULLIF(current_setting('app.school_id',true),''));
ALTER TABLE "parent_report_overrides" ENABLE ROW LEVEL SECURITY;
CREATE POLICY parent_override_school_scope ON "parent_report_overrides"
USING (school_id = NULLIF(current_setting('app.school_id',true),''))
WITH CHECK (school_id = NULLIF(current_setting('app.school_id',true),''));

-- Defence in depth: verified portal links/proofs and report exceptions cannot
-- attach one tenant's private records to another school's account or year.
CREATE FUNCTION assert_verified_parent_student_school() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM users u WHERE u.id=NEW.parent_id AND u.parent_portal_enabled) AND NOT EXISTS (
    SELECT 1 FROM users u JOIN students st ON st.id=NEW.student_id
      JOIN sections se ON se.id=st.section_id JOIN grades g ON g.id=se.grade_id
      JOIN academic_years ay ON ay.id=g.academic_year_id
      WHERE u.id=NEW.parent_id AND u.role='PARENT' AND u.school_id=ay.school_id
  ) THEN RAISE EXCEPTION 'Parent and child school mismatch' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER verified_parent_student_school BEFORE INSERT OR UPDATE OF parent_id,student_id
ON parent_students FOR EACH ROW EXECUTE FUNCTION assert_verified_parent_student_school();

CREATE FUNCTION assert_parent_proof_school() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='UPDATE' THEN
    IF (OLD.school_id,OLD.parent_id,OLD.student_id,OLD.academic_year_id,OLD.reference_key,OLD.amount,OLD.image)
      IS DISTINCT FROM (NEW.school_id,NEW.parent_id,NEW.student_id,NEW.academic_year_id,NEW.reference_key,NEW.amount,NEW.image)
      THEN RAISE EXCEPTION 'Private payment evidence is immutable' USING ERRCODE='23514'; END IF;
    RETURN NEW;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM users u JOIN parent_students ps ON ps.parent_id=u.id
      JOIN students st ON st.id=ps.student_id JOIN sections se ON se.id=st.section_id
      JOIN grades g ON g.id=se.grade_id JOIN academic_years sy ON sy.id=g.academic_year_id
      JOIN academic_years ay ON ay.id=NEW.academic_year_id
      WHERE u.id=NEW.parent_id AND u.role='PARENT' AND u.parent_portal_enabled
        AND ps.student_id=NEW.student_id AND u.school_id=NEW.school_id
        AND sy.school_id=NEW.school_id AND ay.school_id=NEW.school_id
  ) THEN RAISE EXCEPTION 'Parent proof tenant ownership mismatch' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER parent_proof_school BEFORE INSERT OR UPDATE ON parent_payment_proofs
FOR EACH ROW EXECUTE FUNCTION assert_parent_proof_school();

CREATE FUNCTION assert_parent_override_school() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM students st JOIN sections se ON se.id=st.section_id
      JOIN grades g ON g.id=se.grade_id JOIN academic_years sy ON sy.id=g.academic_year_id
      JOIN exam_types et ON et.id=NEW.exam_type_id
      JOIN academic_years ey ON ey.id=et.academic_year_id
      JOIN users u ON u.id=NEW.actor_id
      WHERE st.id=NEW.student_id AND sy.school_id=NEW.school_id
        AND ey.school_id=NEW.school_id AND u.school_id=NEW.school_id AND u.role='ADMIN'
  ) THEN RAISE EXCEPTION 'Parent override tenant ownership mismatch' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER parent_override_school BEFORE INSERT OR UPDATE ON parent_report_overrides
FOR EACH ROW EXECUTE FUNCTION assert_parent_override_school();
