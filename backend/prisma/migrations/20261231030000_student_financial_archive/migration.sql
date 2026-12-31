-- A minimal student row is retained only to preserve historic financial relations.
ALTER TABLE "students" ADD COLUMN "archived_at" TIMESTAMP(3);
ALTER TABLE "admissions" ADD COLUMN "student_id" TEXT;
CREATE INDEX "admissions_student_id_idx" ON "admissions"("student_id");
ALTER TABLE "admissions" ADD CONSTRAINT "admissions_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "students"("id") ON DELETE CASCADE ON UPDATE CASCADE;
-- Link only admissions with an explicit, unique enrollment audit; never match names.
WITH candidates AS (
 SELECT a.id AS admission_id, MIN(s.id) AS student_id
 FROM admissions a JOIN audit_logs l ON l.action = 'FEE_START_SET' AND l.entity = 'Student' AND l.detail->>'admissionId' = a.id
 JOIN students s ON s.id = l.entity_id JOIN sections sec ON sec.id = s.section_id
 JOIN grades g ON g.id = sec.grade_id JOIN academic_years sy ON sy.id = g.academic_year_id
 JOIN academic_years ay ON ay.id = a.academic_year_id AND ay.school_id = sy.school_id
 WHERE a.status = 'ENROLLED' GROUP BY a.id HAVING COUNT(DISTINCT s.id) = 1
)
UPDATE admissions a SET student_id = c.student_id FROM candidates c WHERE a.id = c.admission_id;
ALTER TABLE "students" ADD CONSTRAINT "students_archived_inactive_check" CHECK ("archived_at" IS NULL OR (NOT "is_active" AND "roll_no" IS NULL));
