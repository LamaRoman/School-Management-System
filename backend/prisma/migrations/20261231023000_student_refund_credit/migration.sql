ALTER TYPE "InventoryLedgerRole" ADD VALUE 'STUDENT_REFUND_CREDIT';
CREATE TABLE "student_credit_entries" (
  "id" TEXT NOT NULL, "school_id" TEXT NOT NULL, "student_id" TEXT NOT NULL,
  "academic_year_id" TEXT NOT NULL, "journal_id" TEXT NOT NULL, "kind" TEXT NOT NULL,
  "amount" DECIMAL(16,2) NOT NULL, "reason" TEXT NOT NULL, "refund_method" TEXT,
  CONSTRAINT "student_credit_entries_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "student_credit_entries_kind_amount" CHECK (
    (kind IN ('RETURN','APPLICATION_REVERSAL') AND amount > 0 AND refund_method IS NULL)
    OR (kind = 'APPLICATION' AND amount < 0 AND refund_method IS NULL)
    OR (kind = 'REFUND' AND amount < 0 AND refund_method IN ('CASH','BANK'))
  ),
  FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("student_id") REFERENCES "students"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  FOREIGN KEY ("academic_year_id") REFERENCES "academic_years"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  FOREIGN KEY ("school_id","journal_id") REFERENCES "accounting_journals"("school_id","id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "student_credit_entries_journal_id_key" ON "student_credit_entries"("journal_id");
CREATE INDEX "student_credit_entries_school_id_student_id_idx" ON "student_credit_entries"("school_id","student_id");
CREATE INDEX "student_credit_entries_school_id_academic_year_id_idx" ON "student_credit_entries"("school_id","academic_year_id");
ALTER TABLE "student_credit_entries" ENABLE ROW LEVEL SECURITY;
CREATE POLICY student_credit_read ON "student_credit_entries" FOR SELECT
 USING (school_id = NULLIF(current_setting('app.school_id', true), ''));
CREATE POLICY student_credit_insert ON "student_credit_entries" FOR INSERT
 WITH CHECK (school_id = NULLIF(current_setting('app.school_id', true), '')
   AND EXISTS (SELECT 1 FROM academic_years y WHERE y.id=academic_year_id AND y.school_id=student_credit_entries.school_id)
   AND EXISTS (SELECT 1 FROM students s JOIN sections sec ON sec.id=s.section_id JOIN grades g ON g.id=sec.grade_id JOIN academic_years y ON y.id=g.academic_year_id WHERE s.id=student_id AND y.school_id=student_credit_entries.school_id));
