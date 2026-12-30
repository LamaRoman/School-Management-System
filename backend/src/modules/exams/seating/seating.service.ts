import { BusinessRuleError } from "../../../errors/BusinessRuleError";
import { verifyAcademicYear,verifyExamType,verifyGrade } from "../../schools/schoolScope";
import type { z } from "zod";
import * as validation from "./seating.validation";
import * as repository from "./seating.repository";
import type * as queries from "../examQueries.validation";

export async function listRooms(schoolId: string) {
  const rooms = await repository.findActiveRooms(schoolId);
  return rooms;
}

export async function createRoom(schoolId: string, body: z.infer<typeof validation.createRoomSchema>) {
  const data = body;

  const room = await repository.createRoom(schoolId, data);
  return room;
}

export async function updateRoom(schoolId: string, params: { id: string }, body: z.infer<typeof validation.updateRoomSchema>) {
  const data = body;

  await repository.requireRoom(schoolId, params.id);
  const room = await repository.updateRoom(params.id, data);
  return room;
}

export async function deactivateRoom(schoolId: string, params: { id: string }) {
  await repository.requireRoom(schoolId, params.id);
  await repository.deactivateRoom(params.id);
  return { message: "Room deactivated" };
}

export async function listAllocations(schoolId: string, query: ReturnType<typeof queries.seatingQuery>) {
  const { examTypeId, academicYearId } = query;
  await Promise.all([
    verifyExamType(examTypeId, schoolId),
    verifyAcademicYear(academicYearId, schoolId),
  ]);

  const allocations = await repository.listAllocations(examTypeId, academicYearId);

  const rooms = [...new Map(allocations.map(allocation => [allocation.roomId, allocation.room])).values()]
    .sort((a, b) => a.displayOrder - b.displayOrder || a.name.localeCompare(b.name));

  const grouped = rooms.map((room) => {
    const roomAllocations = allocations
      .filter((a) => a.roomId === room.id)
      .sort((a, b) => (a.seatNumber || 0) - (b.seatNumber || 0));

    return {
      room: { id: room.id, name: room.name, capacity: room.capacity },
      students: roomAllocations.map((a) => ({
        id: a.student.id,
        name: a.student.name,
        nameNp: a.student.nameNp,
        rollNo: a.placementRollNo,
        className: a.placementGradeName,
        section: a.placementSectionName,
        seatNumber: a.seatNumber,
      })),
      filled: roomAllocations.length,
    };
  }).filter((g) => g.filled > 0);

  return grouped;
}

export async function generate(schoolId: string, body: z.infer<typeof validation.generateSchema>) {
  const { examTypeId, academicYearId, gradeIds, method } = body;

  const [exam, , ...grades] = await Promise.all([
    verifyExamType(examTypeId, schoolId),
    verifyAcademicYear(academicYearId, schoolId),
    ...gradeIds.map(gId => verifyGrade(gId, schoolId)),
  ]);
  if (exam.academicYearId !== academicYearId || grades.some(grade => grade.academicYearId !== academicYearId)) {
    throw new BusinessRuleError("Select an exam and grades from the same academic year.");
  }

  // Get all active rooms for this school
  const rooms = await repository.findActiveRooms(schoolId);

  if (rooms.length === 0) {
    throw new BusinessRuleError("No exam rooms defined. Add rooms first.");
  }

  // Get all sections from selected grades, sorted
  const sections = await repository.listGradeSections(gradeIds);
  sections.sort((a, b) => a.grade.displayOrder - b.grade.displayOrder || a.name.localeCompare(b.name));

  // Get all students from those sections
  const students = await repository.listSectionStudents(sections.map((s) => s.id));

  // Sort students by grade displayOrder, section name, rollNo
  students.sort((a, b) => {
    const gradeOrder = a.section.grade.displayOrder - b.section.grade.displayOrder;
    if (gradeOrder !== 0) return gradeOrder;
    const sectionOrder = a.section.name.localeCompare(b.section.name);
    if (sectionOrder !== 0) return sectionOrder;
    return (a.rollNo || 0) - (b.rollNo || 0);
  });

  if (students.length === 0) {
    throw new BusinessRuleError("No active students found in the selected grades.");
  }

  const totalCapacity = rooms.reduce((sum, r) => sum + r.capacity, 0);
  if (students.length > totalCapacity) {
    throw new BusinessRuleError(`Not enough room capacity. Students: ${students.length}, Total capacity: ${totalCapacity}. Add more rooms.`);
  }

  // Shuffle students based on method
  let shuffled: typeof students;

  if (method === "alternating") {
    // Group by section, then interleave
    const bySection: Map<string, typeof students> = new Map();
    for (const stu of students) {
      if (!bySection.has(stu.sectionId)) bySection.set(stu.sectionId, []);
      bySection.get(stu.sectionId)!.push(stu);
    }

    const sectionArrays = Array.from(bySection.values());
    shuffled = [];
    const maxLen = sectionArrays.reduce((max, arr) => Math.max(max, arr.length), 0);
    for (let i = 0; i < maxLen; i++) {
      for (const arr of sectionArrays) {
        if (i < arr.length) {
          shuffled.push(arr[i]);
        }
      }
    }
  } else if (method === "random") {
    // Fisher-Yates shuffle
    shuffled = [...students];
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
  } else {
    // Sequential — already sorted by grade, section, roll
    shuffled = [...students];
  }

  // Assign students to rooms
  let roomIndex = 0;
  let seatInRoom = 0;
  const allocations: repository.SeatPlacement[] = [];

  for (const stu of shuffled) {
    while (roomIndex < rooms.length && seatInRoom >= rooms[roomIndex].capacity) {
      roomIndex++;
      seatInRoom = 0;
    }

    if (roomIndex >= rooms.length) break;

    seatInRoom++;
    allocations.push({
      studentId: stu.id,
      roomId: rooms[roomIndex].id,
      seatNumber: seatInRoom,
      placementGradeName: stu.section.grade.name,
      placementSectionName: stu.section.name,
      placementRollNo: stu.rollNo,
    });
  }

  // Bulk create allocations
  await repository.replaceAllocations(examTypeId, academicYearId, allocations);

  // Build summary
  const summary = rooms.map((room) => {
    const count = allocations.filter((a) => a.roomId === room.id).length;
    return { room: room.name, assigned: count, capacity: room.capacity };
  }).filter((s) => s.assigned > 0);

  return {
      message: `Seating arrangement generated for ${allocations.length} students across ${summary.length} rooms`,
      totalStudents: allocations.length,
      method,
      rooms: summary,
    };
}

export async function clearAllocations(schoolId: string, query: ReturnType<typeof queries.seatingQuery>) {
  const { examTypeId, academicYearId } = query;
  await Promise.all([
    verifyExamType(examTypeId, schoolId),
    verifyAcademicYear(academicYearId, schoolId),
  ]);

  await repository.deleteAllocations(examTypeId, academicYearId);

  return { message: "Seating arrangement cleared" };
}
