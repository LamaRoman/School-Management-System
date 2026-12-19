import prisma from "../../utils/prisma";

type SectionAttendance = {
  sectionId: string; sectionName: string; gradeName: string;
  studentCount: number; present: number; absent: number;
};

export function findActiveYear(schoolId: string) {
  return prisma.academicYear.findFirst({ where: { isActive: true, schoolId }, select: { id: true } });
}

export function countAttendanceBySection(yearId: string, date: string) {
  return prisma.$queryRaw<SectionAttendance[]>`
      SELECT sec.id AS "sectionId", sec.name AS "sectionName", grd.name AS "gradeName",
             COUNT(*)::int AS "studentCount",
             COUNT(*) FILTER (WHERE att.status = 'PRESENT')::int AS present,
             COUNT(*) FILTER (WHERE att.status = 'ABSENT')::int AS absent
      FROM grades grd
      JOIN sections sec ON sec.grade_id = grd.id
      JOIN students stu ON stu.section_id = sec.id AND stu.is_active
      LEFT JOIN daily_attendances att ON att.student_id = stu.id
        AND att.academic_year_id = ${yearId} AND att.date = ${date}
      WHERE grd.academic_year_id = ${yearId}
      GROUP BY sec.id, sec.name, grd.name, grd.display_order
      ORDER BY grd.display_order, grd.name, sec.name
    `;
}

export function countPendingAdmissions(yearId: string) {
  return prisma.admission.count({ where: { academicYearId: yearId, status: "PENDING" } });
}

export function listGradeRosters(yearId: string) {
  return prisma.grade.findMany({
    where: { academicYearId: yearId },
    orderBy: { displayOrder: "asc" },
    include: {
      sections: {
        include: {
          students: { where: { isActive: true }, select: { id: true } },
        },
      },
      subjects: { select: { id: true, fullTheoryMarks: true, fullPracticalMarks: true } },
    },
  });
}

export function listExams(yearId: string) {
  return prisma.examType.findMany({
    where: { academicYearId: yearId },
    orderBy: { displayOrder: "asc" },
  });
}

export function listResults(yearId: string, activeStudentIds: string[]) {
  return prisma.consolidatedResult.findMany({
    where: { academicYearId: yearId, studentId: { in: activeStudentIds } },
    select: { studentId: true, gradeId: true, totalGpa: true, totalPercentage: true },
  });
}

export function listYearAttendance(yearId: string) {
  return prisma.attendance.findMany({
    where: { academicYearId: yearId },
    select: {
      presentDays: true,
      totalDays: true,
      student: { select: { section: { select: { gradeId: true } } } },
    },
  });
}

export function listExamMarks(yearId: string, examIds: string[]) {
  return prisma.mark.findMany({
      where: { academicYearId: yearId, examTypeId: { in: examIds } },
      select: {
        studentId: true,
        examTypeId: true,
        subjectId: true,
        theoryMarks: true,
        practicalMarks: true,
      },
    });
}

export function countTeachers(schoolId: string) {
  return prisma.teacher.count({ where: { isActive: true, schoolId } });
}

export function listAdditionalSubjects(unknownSubjectIds: string[]) {
  return prisma.subject.findMany({
    where: { id: { in: unknownSubjectIds } },
    select: { id: true, fullTheoryMarks: true, fullPracticalMarks: true },
  });
}

export function listAbsentStudents(date: unknown, yearId: string) {
  return prisma.dailyAttendance.findMany({
    where: {
      date: String(date),
      status: "ABSENT",
      academicYearId: yearId,
      student: { isActive: true, section: { grade: { academicYearId: yearId } } },
    },
    include: {
      student: {
        select: {
          id: true,
          name: true,
          rollNo: true,
          section: {
            select: {
              id: true,
              name: true,
              grade: {
                select: {
                  id: true,
                  name: true,
                  displayOrder: true,
                },
              },
            },
          },
        },
      },
    },
    orderBy: [{ student: { section: { grade: { displayOrder: "asc" } } } }],
  });
}
