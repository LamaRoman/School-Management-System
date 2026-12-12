import { Router } from "express";
import prisma from "../utils/prisma";
import { authenticate, authorize, getSchoolId } from "../middleware/auth";
import { verifyAcademicYear } from "../utils/schoolScope";
import {
  calculatePercentage,
} from "../services/grading.service";
import { getDayStatus, type DayStatus } from "../services/schoolDay.service";
import { schoolSetupProgress } from "../services/schoolSetup.service";

const router = Router();

router.get("/school-setup", authenticate, authorize("ADMIN"), async (req, res) => {
  res.json({ data: await schoolSetupProgress(getSchoolId(req)) });
});

// ─── Dashboard cache ──────────────────────────────────────
// Academic analytics are cached across dashboard loads. Today's attendance
// and pending admissions are calculated separately on each request.
//
// Deliberately in-process rather than Redis: one Railway instance, and the
// worst case of a cold cache is the same work the endpoint used to do every
// time. Keyed by school *and* year: the school half is redundant today (a year
// id belongs to exactly one school and is verified above) but it makes the
// tenancy boundary visible at the point where a leak would be worst.
const DASHBOARD_TTL_MS = 5 * 60 * 1000;

type CachedDashboard = {
  summary: { totalStudents: number; totalTeachers: number; overallAttendanceRate: number };
  classAverages: unknown;
  attendanceOverview: unknown;
  termComparison: unknown;
};

const dashboardCache = new Map<string, { expiresAt: number; data: CachedDashboard }>();

const dashboardKey = (schoolId: string, yearId: string) => `${schoolId}::${yearId}`;

function readDashboardCache(schoolId: string, yearId: string): CachedDashboard | null {
  const hit = dashboardCache.get(dashboardKey(schoolId, yearId));
  if (!hit) return null;
  if (hit.expiresAt <= Date.now()) {
    dashboardCache.delete(dashboardKey(schoolId, yearId));
    return null;
  }
  return hit.data;
}

function writeDashboardCache(schoolId: string, yearId: string, data: CachedDashboard): void {
  // Drop anything already expired so the map can't grow without bound as
  // schools and years accumulate.
  const now = Date.now();
  for (const [key, entry] of dashboardCache) {
    if (entry.expiresAt <= now) dashboardCache.delete(key);
  }
  dashboardCache.set(dashboardKey(schoolId, yearId), { expiresAt: now + DASHBOARD_TTL_MS, data });
}

/** Test hook — the suite needs a cold cache between cases. */
export function clearDashboardCache(): void {
  dashboardCache.clear();
}

// GET /api/analytics/dashboard?academicYearId=xxx&todayBS=2081/12/14
router.get("/dashboard", authenticate, authorize("ADMIN"), async (req, res) => {
  const schoolId = getSchoolId(req);
  const { academicYearId, todayBS } = req.query;

  const year = academicYearId
    ? await verifyAcademicYear(String(academicYearId), schoolId)
    : await prisma.academicYear.findFirst({ where: { isActive: true, schoolId }, select: { id: true } });

  if (!year) return res.json({ data: null });
  const yearId = year.id;

  // Fresh on every request. Group by section in one query and use the same active
  // roster as attendance entry. A section is complete when every student is marked.
  const liveSummary = async () => {
    const date = typeof todayBS === "string" ? todayBS : "";
    type SectionAttendance = {
      sectionId: string; sectionName: string; gradeName: string;
      studentCount: number; present: number; absent: number;
    };
    const sectionAttendance: Promise<SectionAttendance[]> = date ? prisma.$queryRaw<SectionAttendance[]>`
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
      ` : Promise.resolve([]);
    const [sections, day, pendingAdmissions] = await Promise.all([
      sectionAttendance,
      date ? getDayStatus(schoolId, date).catch(() => null) : null,
      prisma.admission.count({ where: { academicYearId: yearId, status: "PENDING" } }),
    ]);
    const todayStatus: Pick<DayStatus, "closed" | "reasons"> | null = day
      ? { closed: day.closed, reasons: day.reasons } : null;
    const todayPresent = sections.reduce((sum, section) => sum + section.present, 0);
    const todayAbsent = sections.reduce((sum, section) => sum + section.absent, 0);
    const pendingSections = todayStatus?.closed ? [] : sections
      .map(({ present, absent, ...section }) => ({ ...section, marked: present + absent }))
      .filter(section => section.marked < section.studentCount);

    return { todayPresent, todayAbsent, todayStatus, pendingSections, pendingAdmissions };
  };

  const cached = readDashboardCache(schoolId, yearId);
  if (cached) {
    return res.json({
      data: { ...cached, summary: { ...cached.summary, ...await liveSummary() } },
    });
  }

  const [grades, examTypes] = await Promise.all([
    prisma.grade.findMany({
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
    }),
    prisma.examType.findMany({
      where: { academicYearId: yearId },
      orderBy: { displayOrder: "asc" },
    }),
  ]);

  // studentId → gradeId, for every active student in the year. Every panel
  // below used to re-derive its slice of this with its own query per grade.
  const gradeOfStudent = new Map<string, string>();
  for (const grade of grades) {
    for (const section of grade.sections) {
      for (const student of section.students) gradeOfStudent.set(student.id, grade.id);
    }
  }
  const activeStudentIds = [...gradeOfStudent.keys()];

  // Two batches rather than one Promise.all of five: the pool is 5 connections
  // (utils/prisma.ts), and the landing page should not be able to hold all of
  // them at once while two admins log in together.
  const [consolidatedResults, allAttendances] = await Promise.all([
    prisma.consolidatedResult.findMany({
      where: { academicYearId: yearId, studentId: { in: activeStudentIds } },
      select: { studentId: true, gradeId: true, totalGpa: true, totalPercentage: true },
    }),
    prisma.attendance.findMany({
      where: { academicYearId: yearId },
      select: {
        presentDays: true,
        totalDays: true,
        student: { select: { section: { select: { gradeId: true } } } },
      },
    }),
  ]);

  const [examMarks, totalTeachers] = await Promise.all([
    // Every mark in the year, once. The per-exam loop below used to fetch
    // these one exam at a time with `include: { subject: true }`, joining a
    // full subject row onto every mark; the subject data it needed is already
    // loaded above with the grades.
    examTypes.length > 0
      ? prisma.mark.findMany({
          where: { academicYearId: yearId, examTypeId: { in: examTypes.map((e) => e.id) } },
          select: {
            studentId: true,
            examTypeId: true,
            subjectId: true,
            theoryMarks: true,
            practicalMarks: true,
          },
        })
      : Promise.resolve([]),
    prisma.teacher.count({ where: { isActive: true, schoolId } }),
  ]);

  // ─── 1. Class-wise average GPA ─────────────────────
  const resultsByGrade = new Map<string, { totalGpa: number | null; totalPercentage: number | null }[]>();
  for (const r of consolidatedResults) {
    // A result whose gradeId disagrees with where its student sits now (a
    // mid-year move) belonged to neither grade under the old per-grade query,
    // which filtered on gradeId *and* that grade's students. Keep that.
    if (gradeOfStudent.get(r.studentId) !== r.gradeId) continue;
    const bucket = resultsByGrade.get(r.gradeId);
    if (bucket) bucket.push(r);
    else resultsByGrade.set(r.gradeId, [r]);
  }

  const studentCountByGrade = new Map<string, number>();
  for (const gradeId of gradeOfStudent.values()) {
    studentCountByGrade.set(gradeId, (studentCountByGrade.get(gradeId) ?? 0) + 1);
  }

  const classAverages = grades.map((grade) => {
    const studentCount = studentCountByGrade.get(grade.id) ?? 0;
    const results = resultsByGrade.get(grade.id) ?? [];
    if (studentCount === 0 || results.length === 0) {
      return { gradeName: grade.name, avgGpa: 0, avgPct: 0, studentCount };
    }
    return {
      gradeName: grade.name,
      avgGpa: parseFloat((results.reduce((a, r) => a + (r.totalGpa || 0), 0) / results.length).toFixed(2)),
      avgPct: parseFloat((results.reduce((a, r) => a + (r.totalPercentage || 0), 0) / results.length).toFixed(1)),
      studentCount,
    };
  });

  // ─── 2. Attendance overview  // ─── 4. Attendance overview ────────────────────────
  const overallPresentDays = allAttendances.reduce((a, r) => a + r.presentDays, 0);
  const overallTotalDays = allAttendances.reduce((a, r) => a + r.totalDays, 0);
  const overallAttendanceRate = overallTotalDays > 0
    ? parseFloat(((overallPresentDays / overallTotalDays) * 100).toFixed(1))
    : 0;

  // Per-grade attendance. Matched on gradeId rather than grade *name* as
  // before — same result, minus the assumption that names are unique.
  const attendanceByGrade = new Map<string, { present: number; total: number }>();
  for (const a of allAttendances) {
    const gradeId = a.student.section.gradeId;
    const bucket = attendanceByGrade.get(gradeId) ?? { present: 0, total: 0 };
    bucket.present += a.presentDays;
    bucket.total += a.totalDays;
    attendanceByGrade.set(gradeId, bucket);
  }

  const gradeAttendance = grades.map((grade) => {
    const bucket = attendanceByGrade.get(grade.id);
    return {
      gradeName: grade.name,
      rate: bucket && bucket.total > 0
        ? parseFloat(((bucket.present / bucket.total) * 100).toFixed(1))
        : 0,
    };
  });

  // ─── 3. Term comparison ────────────────────────────
  // Full marks come from the subjects already loaded with the grades. A mark
  // can in principle reference a subject from another year's grade — nothing
  // enforces that pairing (the S4 class of gap) — so fetch any stragglers
  // rather than silently dropping them from the average.
  const fullMarksBySubject = new Map<string, number>();
  for (const grade of grades) {
    for (const s of grade.subjects) {
      fullMarksBySubject.set(s.id, s.fullTheoryMarks + s.fullPracticalMarks);
    }
  }
  const unknownSubjectIds = [
    ...new Set(examMarks.map((m) => m.subjectId).filter((id) => !fullMarksBySubject.has(id))),
  ];
  if (unknownSubjectIds.length > 0) {
    const extra = await prisma.subject.findMany({
      where: { id: { in: unknownSubjectIds } },
      select: { id: true, fullTheoryMarks: true, fullPracticalMarks: true },
    });
    for (const s of extra) {
      fullMarksBySubject.set(s.id, s.fullTheoryMarks + s.fullPracticalMarks);
    }
  }

  const perExamStudents = new Map<string, Map<string, { totalPct: number; count: number }>>();
  for (const exam of examTypes) perExamStudents.set(exam.id, new Map());
  for (const m of examMarks) {
    const studentMap = perExamStudents.get(m.examTypeId);
    if (!studentMap) continue;
    const fullMarks = fullMarksBySubject.get(m.subjectId) ?? 0;
    const obtained = (m.theoryMarks || 0) + (m.practicalMarks || 0);
    const pct = calculatePercentage(obtained, fullMarks);

    const entry = studentMap.get(m.studentId) || { totalPct: 0, count: 0 };
    entry.totalPct += pct;
    entry.count++;
    studentMap.set(m.studentId, entry);
  }

  const termComparison = examTypes.map((exam) => {
    const studentMap = perExamStudents.get(exam.id)!;
    if (studentMap.size === 0) {
      return { examName: exam.name, avgPercentage: 0, studentCount: 0 };
    }
    const studentAvgs = [...studentMap.values()].map((e) => e.totalPct / e.count);
    return {
      examName: exam.name,
      avgPercentage: parseFloat(
        (studentAvgs.reduce((a, b) => a + b, 0) / studentAvgs.length).toFixed(1)
      ),
      studentCount: studentMap.size,
    };
  });

  // ─── Summary stats ────────────────────────────────
  const totalStudents = activeStudentIds.length;

  const payload: CachedDashboard = {
    summary: { totalStudents, totalTeachers, overallAttendanceRate },
    classAverages,
    attendanceOverview: {
      overallRate: overallAttendanceRate,
      gradeWise: gradeAttendance,
    },
    termComparison,
  };
  writeDashboardCache(schoolId, yearId, payload);

  res.json({
    data: { ...payload, summary: { ...payload.summary, ...await liveSummary() } },
  });
});

// GET /api/analytics/absent-students?date=2081/12/14&academicYearId=xxx
// Returns absent students for a given BS date, grouped by grade → section
router.get("/absent-students", authenticate, authorize("ADMIN"), async (req, res) => {
  const schoolId = getSchoolId(req);
  const { date, academicYearId } = req.query;

  if (!date) {
    return res.status(400).json({ error: "date is required" });
  }

  const yearId = academicYearId
    ? String(academicYearId)
    : (await prisma.academicYear.findFirst({ where: { isActive: true, schoolId } }))?.id;

  if (yearId) await verifyAcademicYear(yearId, schoolId);

  if (!yearId) {
    return res.json({ data: [] });
  }

  const absentRecords = await prisma.dailyAttendance.findMany({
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

  // Group by grade → section
  const grouped: Record<
    string,
    {
      gradeId: string;
      gradeName: string;
      sections: Record<
        string,
        {
          sectionId: string;
          sectionName: string;
          students: { id: string; name: string; rollNo: number | null }[];
        }
      >;
    }
  > = {};

  for (const record of absentRecords) {
    const { student } = record;
    const grade = student.section.grade;
    const section = student.section;

    if (!grouped[grade.id]) {
      grouped[grade.id] = {
        gradeId: grade.id,
        gradeName: grade.name,
        sections: {},
      };
    }

    if (!grouped[grade.id].sections[section.id]) {
      grouped[grade.id].sections[section.id] = {
        sectionId: section.id,
        sectionName: section.name,
        students: [],
      };
    }

    grouped[grade.id].sections[section.id].students.push({
      id: student.id,
      name: student.name,
      rollNo: student.rollNo,
    });
  }

  // Convert to array, sort students by rollNo within each section
  const result = Object.values(grouped).map((g) => ({
    gradeId: g.gradeId,
    gradeName: g.gradeName,
    sections: Object.values(g.sections).map((s) => ({
      sectionId: s.sectionId,
      sectionName: s.sectionName,
      students: s.students.sort((a, b) => (a.rollNo ?? 999) - (b.rollNo ?? 999)),
    })),
  }));

  res.json({ data: result });
});

export default router;