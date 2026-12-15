CREATE TABLE "student_year_placements" (
    "student_id" TEXT NOT NULL REFERENCES "students"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "academic_year_id" TEXT NOT NULL REFERENCES "academic_years"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "section_id" TEXT NOT NULL REFERENCES "sections"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "roll_no" INTEGER,
    PRIMARY KEY ("student_id", "academic_year_id")
);

CREATE INDEX "student_year_placements_section_id_idx" ON "student_year_placements"("section_id");

CREATE FUNCTION "record_student_year_placement"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    INSERT INTO "student_year_placements" ("student_id", "academic_year_id", "section_id", "roll_no")
    SELECT OLD."id", old_grade."academic_year_id", OLD."section_id", OLD."roll_no"
    FROM "sections" old_section
    JOIN "grades" old_grade ON old_grade."id" = old_section."grade_id"
    JOIN "sections" new_section ON new_section."id" = NEW."section_id"
    JOIN "grades" new_grade ON new_grade."id" = new_section."grade_id"
    WHERE old_section."id" = OLD."section_id"
      AND old_grade."academic_year_id" <> new_grade."academic_year_id"
    ON CONFLICT ("student_id", "academic_year_id") DO UPDATE
      SET "section_id" = EXCLUDED."section_id", "roll_no" = EXCLUDED."roll_no";
    RETURN NEW;
END;
$$;

CREATE TRIGGER "student_year_placement_on_move"
AFTER UPDATE OF "section_id" ON "students"
FOR EACH ROW WHEN (OLD."section_id" IS DISTINCT FROM NEW."section_id")
EXECUTE FUNCTION "record_student_year_placement"();
