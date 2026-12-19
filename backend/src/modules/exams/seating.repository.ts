import prisma from "../../utils/prisma";
import type { z } from "zod";
import type * as validation from "./seating.validation";

export function findActiveRooms(schoolId: string) {
  return prisma.examRoom.findMany({
    where: { isActive: true, schoolId },
    orderBy: { displayOrder: "asc" },
  });
}

export function createRoom(schoolId: string, data: z.infer<typeof validation.createRoomSchema>) {
  return prisma.examRoom.create({
    data: { schoolId, name: data.name, capacity: data.capacity, displayOrder: data.displayOrder },
  });
}

export function requireRoom(schoolId: string, id: string) {
  return prisma.examRoom.findFirstOrThrow({ where: { id: id, schoolId } });
}

export function updateRoom(id: string, data: z.infer<typeof validation.updateRoomSchema>) {
  return prisma.examRoom.update({
    where: { id: id },
    data,
  });
}

export function deactivateRoom(id: string) {
  return prisma.examRoom.update({
    where: { id: id },
    data: { isActive: false },
  });
}

export function listAllocations(examTypeId: unknown, academicYearId: unknown) {
  return prisma.seatAllocation.findMany({
    where: {
      examTypeId: String(examTypeId),
      academicYearId: String(academicYearId),
    },
    include: {
      student: {
        include: {
          section: {
            include: { grade: true },
          },
        },
      },
      room: true,
    },
    orderBy: { seatNumber: "asc" },
  });
}

export function listGradeSections(gradeIds: string[]) {
  return prisma.section.findMany({
    where: { gradeId: { in: gradeIds } },
    include: { grade: true },
  });
}

export function listSectionStudents(sectionIds: string[]) {
  return prisma.student.findMany({
    where: {
      sectionId: { in: sectionIds },
      isActive: true,
      status: "ACTIVE",
    },
    include: {
      section: {
        include: { grade: true },
      },
    },
  });
}

export function deleteAllocations(examTypeId: string, academicYearId: string) {
  return prisma.seatAllocation.deleteMany({
    where: { examTypeId, academicYearId },
  });
}

export function replaceAllocations(
  examTypeId: string,
  academicYearId: string,
  allocations: { studentId: string; roomId: string; seatNumber: number }[],
) {
  return prisma.$transaction([
    prisma.seatAllocation.deleteMany({ where: { examTypeId, academicYearId } }),
    prisma.seatAllocation.createMany({
      data: allocations.map(allocation => ({ ...allocation, examTypeId, academicYearId })),
    }),
  ]);
}
