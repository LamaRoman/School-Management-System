import { Prisma } from "@prisma/client";
import prisma from "../../utils/prisma";

export function findSection(sectionId: string, gradeId: string) {
  return prisma.section.findFirst({ where: { id: sectionId, gradeId }, select: { id: true } });
}

export function listSectionStudents(schoolId: string, academicYearId: string, sectionId: string, studentSelect: { id: true; name: true; rollNo: true; sectionId: true }) {
  return prisma.student.findMany({
    where: {
      archivedAt: null, section: { grade: { academicYear: { schoolId } } },
      OR: [
        { sectionId },
        {
          NOT: { section: { grade: { academicYearId } } },
          historicalPlacements: { some: { sectionId, academicYearId } },
        },
      ],
    },
    select: {
      ...studentSelect,
      historicalPlacements: { where: { sectionId, academicYearId }, select: { rollNo: true } },
    },
    orderBy: { name: "asc" },
  });
}

export function listHistoricalCandidates(schoolId: string, academicYearId: string, gradeId: string, fromYear: Prisma.MarkWhereInput) {
  return prisma.student.findMany({
    where: {
      archivedAt: null, section: { grade: { academicYear: { schoolId } } },
      NOT: { section: { grade: { academicYearId } } },
      historicalPlacements: { none: { academicYearId } },
      OR: [
        { marks: { some: { ...fromYear, subject: { gradeId } } } },
        { results: { some: { academicYearId, gradeId } } },
      ],
    },
    select: {
      id: true,
      name: true,
      marks: { where: fromYear, select: { subject: { select: { gradeId: true } } } },
      results: { where: { academicYearId }, select: { gradeId: true } },
    },
    orderBy: { name: "asc" },
  });
}
