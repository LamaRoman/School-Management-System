-- Prevent an in-flight academic write from recreating a record after profile deletion.
-- The archive transaction locks the student row; normal academic inserts/updates
-- use a compatible row lock first and fail if the archive has completed.
CREATE FUNCTION reject_archived_student_record() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE deleted_at timestamp;
BEGIN
  IF NEW.student_id IS NULL THEN RETURN NEW; END IF;
  SELECT archived_at INTO deleted_at FROM students WHERE id=NEW.student_id FOR SHARE;
  IF deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'Student profile has been permanently deleted' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['marks','attendances','daily_attendances','exam_attendances','consolidated_results','observation_results','seat_allocations','student_optional_subjects','parent_students','parent_report_overrides','admissions','student_fee_assignments','student_fee_overrides','student_fee_starts'] LOOP
    EXECUTE format('CREATE TRIGGER archive_student_write_guard BEFORE INSERT OR UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION reject_archived_student_record()',t);
  END LOOP;
END;
$$;
-- Posted receipts may still be automatically recognized, but no new receipt can
-- be attached to an archived student. Historic snapshots remain readable.
CREATE TRIGGER archive_student_payment_guard BEFORE INSERT ON fee_payments FOR EACH ROW EXECUTE FUNCTION reject_archived_student_record();
CREATE TRIGGER archive_student_notice_guard BEFORE INSERT ON fee_notices FOR EACH ROW EXECUTE FUNCTION reject_archived_student_record();
CREATE TRIGGER archive_student_credit_guard BEFORE INSERT ON student_credit_entries FOR EACH ROW EXECUTE FUNCTION reject_archived_student_record();
ALTER TABLE students ADD CONSTRAINT students_archived_profile_scrubbed_check CHECK (archived_at IS NULL OR (
  name_np IS NULL AND date_of_birth IS NULL AND symbol_number IS NULL AND gender IS NULL AND father_name IS NULL AND mother_name IS NULL AND guardian_name IS NULL AND guardian_phone IS NULL AND address IS NULL AND photo IS NULL AND
  father_phone IS NULL AND mother_phone IS NULL AND father_occupation IS NULL AND mother_occupation IS NULL AND food_allergy IS NULL AND government_student_id IS NULL AND parent_email IS NULL AND transportation_required IS NULL AND medical_condition IS NULL AND medical_details IS NULL));
