import * as years from "./academicYear.repository";
import type { CreateAcademicYear, UpdateAcademicYear } from "./academicYear.validation";

export function list(schoolId: string) {
  return years.list(schoolId);
}

export function getActive(schoolId: string) {
  return years.findActive(schoolId);
}

export function get(schoolId: string, id: string) {
  return years.find(schoolId, id);
}

export function create(schoolId: string, input: CreateAcademicYear) {
  return years.inTransaction(async tx => {
    if (input.isActive) await years.deactivateCurrent(tx, schoolId);
    return years.create(tx, schoolId, input);
  });
}

export function update(schoolId: string, id: string, input: UpdateAcademicYear) {
  return years.inTransaction(async tx => {
    if (input.isActive) await years.deactivateCurrent(tx, schoolId);
    return years.update(tx, schoolId, id, input);
  });
}

export async function remove(schoolId: string, id: string, confirmation: string) {
  await years.remove(schoolId, id, confirmation);
}
