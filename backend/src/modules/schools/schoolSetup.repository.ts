import prisma from "../../utils/prisma";

interface SchoolSetup {
  academicYear: boolean;
  classes: boolean;
  subjects: boolean;
  exams: boolean;
  teachers: boolean;
  assignments: boolean;
  students: boolean;
}

export async function readSchoolSetupProgress(schoolId: string): Promise<SchoolSetup> {
  const [progress] = await prisma.$queryRaw<[SchoolSetup]>`
    WITH current_year AS (
      SELECT id FROM academic_years WHERE school_id = ${schoolId} AND is_active
    ),
    class_sections AS (
      SELECT section.id, section.grade_id
      FROM sections section
      JOIN grades grade ON grade.id = section.grade_id
      JOIN current_year year ON year.id = grade.academic_year_id
    ),
    teaching_accounts AS (
      SELECT teacher.id
      FROM teachers teacher
      JOIN users account ON account.teacher_id = teacher.id
      WHERE teacher.school_id = ${schoolId} AND teacher.is_active
        AND account.school_id = ${schoolId} AND account.is_active AND account.role = 'TEACHER'
    ),
    assigned_classes AS (
      SELECT section.id
      FROM class_sections section
      JOIN teacher_assignments assignment ON assignment.section_id = section.id
      JOIN teaching_accounts teacher ON teacher.id = assignment.teacher_id
      LEFT JOIN subjects subject ON subject.id = assignment.subject_id AND subject.grade_id = section.grade_id
      WHERE NOT assignment.is_temporary OR assignment.expires_at IS NULL OR assignment.expires_at > NOW()
      GROUP BY section.id
      HAVING BOOL_OR(assignment.is_class_teacher) AND BOOL_OR(NOT assignment.is_class_teacher AND subject.id IS NOT NULL)
    )
    SELECT
      EXISTS(SELECT 1 FROM current_year) AS "academicYear",
      EXISTS(SELECT 1 FROM class_sections) AS classes,
      EXISTS(SELECT 1 FROM subjects JOIN class_sections ON class_sections.grade_id = subjects.grade_id) AS subjects,
      EXISTS(SELECT 1 FROM exam_types JOIN current_year ON current_year.id = exam_types.academic_year_id) AS exams,
      EXISTS(SELECT 1 FROM teaching_accounts) AS teachers,
      EXISTS(SELECT 1 FROM assigned_classes) AS assignments,
      EXISTS(SELECT 1 FROM students JOIN class_sections ON class_sections.id = students.section_id
        WHERE students.is_active AND students.status = 'ACTIVE') AS students
  `;
  return progress;
}
