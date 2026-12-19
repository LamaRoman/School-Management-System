import prisma from "../../utils/prisma";

type ReportGrade = { id: string; name: string; academicYearId: string };
type CurrentPlacement = { section: { name: string; grade: ReportGrade }; rollNo: number | null };

export interface ReportPlacement {
  grade: ReportGrade;
  sectionName: string | null;
  rollNo: number | null;
  inferElectivesFromMarks: boolean;
}

/** Resolve one student's class for the requested year without using a newer class as a fallback. */
export async function resolveReportPlacement(
  studentId: string,
  academicYearId: string,
  current: CurrentPlacement,
  resultsGradeId: string | undefined,
  markedGradeIds: string[],
): Promise<ReportPlacement | null> {
  if (current.section.grade.academicYearId === academicYearId) {
    return { grade: current.section.grade, sectionName: current.section.name, rollNo: current.rollNo, inferElectivesFromMarks: false };
  }

  const recorded = await prisma.studentYearPlacement.findUnique({
    where: { studentId_academicYearId: { studentId, academicYearId } },
    include: { section: { include: { grade: true } } },
  });
  if (recorded?.section.grade.academicYearId === academicYearId) {
    return { grade: recorded.section.grade, sectionName: recorded.section.name, rollNo: recorded.rollNo, inferElectivesFromMarks: false };
  }

  // Older promotions may only have left marks or a consolidated result for the year.
  const uniqueMarkedGrades = [...new Set(markedGradeIds)];
  const gradeId = resultsGradeId ?? (uniqueMarkedGrades.length === 1 ? uniqueMarkedGrades[0] : undefined);
  if (!gradeId) return null;
  const grade = await prisma.grade.findFirst({ where: { id: gradeId, academicYearId } });
  return grade ? { grade, sectionName: null, rollNo: null, inferElectivesFromMarks: true } : null;
}
