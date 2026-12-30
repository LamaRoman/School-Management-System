import { BusinessRuleError } from "../../errors/BusinessRuleError";
import { withPrivateLogo } from "../upload/upload.service";
import * as schools from "./school.repository";
import { sanitizeSchool } from "./sanitizeSchool";
import type { SchoolProfile, SchoolWeek } from "./school.validation";

export async function getProfile(schoolId: string) {
  const school = await schools.findSchool(schoolId);
  return school ? withPrivateLogo(sanitizeSchool(school), schoolId) : null;
}

export async function updateProfile(schoolId: string, profile: SchoolProfile) {
  const { name, logo, ...fields } = profile;
  // Registered identity is managed through Super Admin only. Older clients
  // may include the current name, but must never be able to overwrite it.
  if (name !== undefined) {
    const current = await schools.findSchool(schoolId);
    if (name !== current?.name) throw new BusinessRuleError("School name is managed by Super Admin.");
  }
  if (logo !== undefined) {
    const current = await schools.findLogo(schoolId);
    if (logo !== current?.logo && !(logo === "" && !current?.logo)) throw new BusinessRuleError("Use the dedicated school logo upload or removal action.");
  }
  return withPrivateLogo(sanitizeSchool(await schools.updateSchool(schoolId, {
    ...fields,
    email: profile.email === "" ? null : profile.email,
  })), schoolId);
}

export async function updateWeek(schoolId: string, { weeklyOffDays }: SchoolWeek) {
  const days = [...new Set(weeklyOffDays)].sort((a, b) => a - b);
  await schools.updateSchool(schoolId, { weeklyOffDays: days });
  return { weeklyOffDays: days };
}
