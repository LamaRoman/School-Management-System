import { BusinessRuleError } from "../../../errors/BusinessRuleError";
import { NotFoundError } from "../../../errors/NotFoundError";
import { verifyGrade } from "../../schools/schoolScope";
import * as sections from "./section.repository";
import { withoutProfileFields } from "../../users/students/studentProfileFields";
import type { CreateSection, UpdateSection } from "./section.validation";

const sectionNotFound = "Section not found or access denied";

export async function list(schoolId: string, gradeId?: string) {
  if (gradeId) await verifyGrade(gradeId, schoolId);
  return sections.list(schoolId, gradeId);
}

export async function get(schoolId: string, id: string) {
  const section = await sections.find(schoolId, id);
  if (!section) throw new NotFoundError(sectionNotFound);
  // The roster response is not the privileged student profile endpoint.
  return { ...section, students: section.students.map(withoutProfileFields) };
}

export async function requireSection(schoolId: string, id: string) {
  const section = await sections.findGradeId(schoolId, id);
  if (!section) throw new NotFoundError(sectionNotFound);
  return section;
}

export async function create(schoolId: string, input: CreateSection) {
  await verifyGrade(input.gradeId, schoolId);
  return sections.create(schoolId, input);
}

export async function update(schoolId: string, id: string, input: UpdateSection) {
  if (input.gradeId) await verifyGrade(input.gradeId, schoolId);
  return sections.update(schoolId, id, input);
}

export async function remove(schoolId: string, id: string) {
  const { gradeId } = await requireSection(schoolId, id);
  if (await sections.countForGrade(schoolId, gradeId) <= 1) {
    throw new BusinessRuleError("Cannot delete the last section. Every grade must have at least one section.");
  }
  await sections.remove(schoolId, id, gradeId);
}
