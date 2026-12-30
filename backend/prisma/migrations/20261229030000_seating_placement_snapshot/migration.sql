ALTER TABLE "seat_allocations"
    ADD COLUMN "placement_grade_name" TEXT,
    ADD COLUMN "placement_section_name" TEXT,
    ADD COLUMN "placement_roll_no" INTEGER;

-- Prefer the preserved placement for the exam year. A student's current
-- placement is usable only when it belongs to that same academic year.
WITH placements AS (
    SELECT a.id,
           COALESCE(p.section_id, CASE WHEN cg.academic_year_id = a.academic_year_id AND s.updated_at <= a.created_at THEN s.section_id END) AS section_id,
           CASE WHEN p.student_id IS NOT NULL THEN p.roll_no
                WHEN cg.academic_year_id = a.academic_year_id AND s.updated_at <= a.created_at THEN s.roll_no END AS roll_no
    FROM seat_allocations AS a
    JOIN students AS s ON s.id = a.student_id
    JOIN sections AS cs ON cs.id = s.section_id
    JOIN grades AS cg ON cg.id = cs.grade_id
    LEFT JOIN student_year_placements AS p ON p.student_id = a.student_id AND p.academic_year_id = a.academic_year_id
)
UPDATE seat_allocations AS a
SET placement_grade_name = g.name,
    placement_section_name = sec.name,
    placement_roll_no = p.roll_no
FROM placements AS p
JOIN sections AS sec ON sec.id = p.section_id
JOIN grades AS g ON g.id = sec.grade_id
WHERE a.id = p.id;
