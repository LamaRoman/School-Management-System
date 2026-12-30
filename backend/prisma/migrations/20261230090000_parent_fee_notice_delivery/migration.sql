CREATE TABLE "parent_fee_notice_deliveries" (
  "id" TEXT PRIMARY KEY,
  "school_id" TEXT NOT NULL REFERENCES "schools"("id") ON DELETE CASCADE,
  "academic_year_id" TEXT NOT NULL REFERENCES "academic_years"("id") ON DELETE CASCADE,
  "student_id" TEXT NOT NULL, "parent_id" TEXT NOT NULL, "actor_id" TEXT NOT NULL,
  "recipient" TEXT NOT NULL, "sender" TEXT NOT NULL,
  "request_key" TEXT NOT NULL, "fingerprint" TEXT NOT NULL,
  "snapshot" JSONB NOT NULL, "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "pfn_delivery_request_recipient_key"
ON "parent_fee_notice_deliveries" ("school_id","request_key","student_id","parent_id");
CREATE INDEX "pfn_delivery_school_year_date_idx"
ON "parent_fee_notice_deliveries" ("school_id","academic_year_id","created_at","id");
CREATE INDEX "pfn_delivery_parent_student_date_idx"
ON "parent_fee_notice_deliveries" ("school_id","parent_id","student_id","created_at");
ALTER TABLE "parent_fee_notice_deliveries" ENABLE ROW LEVEL SECURITY;
CREATE POLICY parent_fee_notice_school_scope ON "parent_fee_notice_deliveries"
USING (school_id = NULLIF(current_setting('app.school_id',true),''))
WITH CHECK (school_id = NULLIF(current_setting('app.school_id',true),''));

CREATE FUNCTION assert_parent_fee_notice_delivery() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='UPDATE' THEN RAISE EXCEPTION 'Sent fee notice is immutable' USING ERRCODE='23514'; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM users p JOIN parent_students ps ON ps.parent_id=p.id
    JOIN students st ON st.id=ps.student_id
    JOIN sections se ON se.id=st.section_id JOIN grades g ON g.id=se.grade_id
    JOIN academic_years ay ON ay.id=g.academic_year_id
    JOIN users a ON a.id=NEW.actor_id
    WHERE p.id=NEW.parent_id AND p.role='PARENT' AND p.parent_portal_enabled AND p.is_active
      AND st.id=NEW.student_id AND st.is_active AND st.status='ACTIVE'
      AND ay.id=NEW.academic_year_id AND ay.school_id=NEW.school_id
      AND p.school_id=NEW.school_id AND a.school_id=NEW.school_id AND a.role='ACCOUNTANT' AND a.is_active
  ) THEN RAISE EXCEPTION 'Fee notice recipient or school mismatch' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER parent_fee_notice_delivery_scope BEFORE INSERT OR UPDATE ON parent_fee_notice_deliveries
FOR EACH ROW EXECUTE FUNCTION assert_parent_fee_notice_delivery();
