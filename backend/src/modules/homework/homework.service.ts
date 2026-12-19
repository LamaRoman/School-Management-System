import { ForbiddenError } from "../../errors/ForbiddenError";
import type { AuthPayload } from "../auth/auth";
import { verifyAcademicYear, verifySection, verifySubjectInSection } from "../schools/schoolScope";
import * as homework from "./homework.repository";
import type { CreateHomework, HomeworkQuery, UpdateHomework } from "./homework.validation";

type Actor = Pick<AuthPayload, "role" | "userId">;

export function list(schoolId: string, user: Actor, filters: HomeworkQuery) {
  return homework.list(schoolId, filters, user.role === "TEACHER" ? user.userId : undefined);
}

export function get(schoolId: string, id: string) {
  return homework.find(schoolId, id);
}

export async function create(schoolId: string, user: Actor, input: CreateHomework) {
  await verifySection(input.sectionId, schoolId);
  await verifyAcademicYear(input.academicYearId, schoolId);
  await verifySubjectInSection(input.subjectId, input.sectionId);

  if (user.role === "TEACHER") {
    const teacherId = await homework.findTeacherId(user.userId);
    if (!teacherId) throw new ForbiddenError("Teacher record not found");
    if (!await homework.hasSubjectAssignment(teacherId, input.sectionId, input.subjectId)) {
      throw new ForbiddenError("You are not assigned to this section/subject");
    }
  }

  return homework.create({
    title: input.title,
    assignedDate: input.assignedDate,
    subjectId: input.subjectId,
    sectionId: input.sectionId,
    academicYearId: input.academicYearId,
    assignedById: user.userId,
    description: input.description || null,
    dueDate: input.dueDate || null,
  });
}

export async function requireEditAccess(schoolId: string, user: Actor, id: string) {
  const { assignedById } = await homework.findAuthor(schoolId, id);
  if (user.role !== "ADMIN" && assignedById !== user.userId) {
    throw new ForbiddenError("You can only edit homework you created");
  }
}

export function update(schoolId: string, id: string, input: UpdateHomework) {
  return homework.update(schoolId, id, input);
}

export async function remove(schoolId: string, user: Actor, id: string) {
  const { assignedById } = await homework.findAuthor(schoolId, id);
  if (user.role !== "ADMIN" && assignedById !== user.userId) {
    throw new ForbiddenError("You can only delete homework you created");
  }
  await homework.deactivate(schoolId, id);
}
