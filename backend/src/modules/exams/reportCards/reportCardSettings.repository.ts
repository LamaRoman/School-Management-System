import prisma from "../../../utils/prisma";
import type { z } from "zod";
import type * as validation from "./reportCardSettings.validation";

export function findSchool(schoolId: string) {
  return prisma.school.findUnique({ where: { id: schoolId } });
}

export function findSettings(schoolId: string) {
  return prisma.reportCardSettings.findUnique({
    where: { schoolId: schoolId },
  });
}

export function createDefaults(schoolId: string) {
  return prisma.reportCardSettings.create({
    data: {
      schoolId: schoolId,
      design: "MODERN_ACADEMIC",
      showTheoryPrac: true,
      showGrade: true,
      showGpa: true,
      showAttendance: true,
      showPromotion: true,
      showNepaliName: false,
      logoPosition: "center",
      logoSize: "medium",
    },
  });
}

export function upsertSettings(schoolId: string, data: z.infer<typeof validation.updateSchema>) {
  return prisma.reportCardSettings.upsert({
    where: { schoolId: schoolId },
    update: data,
    create: {
      schoolId: schoolId,
      design: "MODERN_ACADEMIC",
      ...data,
    },
  });
}
