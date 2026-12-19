import { NotFoundError } from "../../../errors/NotFoundError";
import { verifyAcademicYear } from "../../schools/schoolScope";
import * as grades from "./grade.repository";
import type { CreateGrade, UpdateGrade } from "./grade.validation";

export async function list(schoolId: string, academicYearId?: string) {
  if (academicYearId) await verifyAcademicYear(academicYearId, schoolId);
  return grades.list(schoolId, academicYearId);
}

export async function get(schoolId: string, id: string) {
  const grade = await grades.find(schoolId, id);
  if (!grade) throw new NotFoundError("Grade not found or access denied");
  return grade;
}

export async function create(schoolId: string, input: CreateGrade) {
  await verifyAcademicYear(input.academicYearId, schoolId);
  return grades.createWithSections(schoolId, input, ["A"]);
}

export async function update(schoolId: string, id: string, input: UpdateGrade) {
  if (input.academicYearId) await verifyAcademicYear(input.academicYearId, schoolId);
  return grades.update(schoolId, id, input);
}

export async function remove(schoolId: string, id: string) {
  await grades.remove(schoolId, id);
}
