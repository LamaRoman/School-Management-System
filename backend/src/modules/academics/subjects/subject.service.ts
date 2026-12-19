import { NotFoundError } from "../../../errors/NotFoundError";
import { verifyGrade } from "../../schools/schoolScope";
import * as subjects from "./subject.repository";
import type { BulkCreateSubjects, CreateSubject, UpdateSubject } from "./subject.validation";

const subjectNotFound = "Subject not found or access denied";

export async function list(schoolId: string, gradeId?: string) {
  if (gradeId) await verifyGrade(gradeId, schoolId);
  return subjects.list(schoolId, gradeId);
}

export async function get(schoolId: string, id: string) {
  const subject = await subjects.find(schoolId, id);
  if (!subject) throw new NotFoundError(subjectNotFound);
  return subject;
}

export async function requireSubject(schoolId: string, id: string) {
  if (!await subjects.exists(schoolId, id)) throw new NotFoundError(subjectNotFound);
}

export async function create(schoolId: string, input: CreateSubject) {
  await verifyGrade(input.gradeId, schoolId);
  return subjects.create(schoolId, input);
}

export async function createBulk(schoolId: string, input: BulkCreateSubjects) {
  await verifyGrade(input.gradeId, schoolId);
  const ordered = input.subjects.map((subject, index) => ({
    ...subject,
    gradeId: input.gradeId,
    displayOrder: subject.displayOrder || index + 1,
  }));
  return subjects.createBulk(schoolId, ordered);
}

export async function update(schoolId: string, id: string, input: UpdateSubject) {
  if (input.gradeId) await verifyGrade(input.gradeId, schoolId);
  return subjects.update(schoolId, id, input);
}

export async function remove(schoolId: string, id: string) {
  await requireSubject(schoolId, id);
  await subjects.remove(schoolId, id);
}
