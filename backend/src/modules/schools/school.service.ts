import * as schools from "./school.repository";
import { sanitizeSchool } from "./sanitizeSchool";
import type { SchoolProfile, SchoolWeek } from "./school.validation";

export async function getProfile(schoolId: string) {
  const school = await schools.findSchool(schoolId);
  return school ? sanitizeSchool(school) : null;
}

export async function updateProfile(schoolId: string, profile: SchoolProfile) {
  return sanitizeSchool(await schools.updateSchool(schoolId, profile));
}

export async function updateWeek(schoolId: string, { weeklyOffDays }: SchoolWeek) {
  const days = [...new Set(weeklyOffDays)].sort((a, b) => a - b);
  await schools.updateSchool(schoolId, { weeklyOffDays: days });
  return { weeklyOffDays: days };
}
