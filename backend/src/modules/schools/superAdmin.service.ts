import { signedOwnedMedia, withPrivateLogo } from "../upload/upload.service";
import bcrypt from "bcryptjs";
import { BusinessRuleError } from "../../errors/BusinessRuleError";
import { ConflictError } from "../../errors/ConflictError";
import { NotFoundError } from "../../errors/NotFoundError";
import { invalidatePublicOriginsCache } from "../communications/website/publicOrigins.service";
import { sanitizeSchool } from "./sanitizeSchool";
import * as schools from "./superAdmin.repository";
import type { AddSchoolAdmin, CreateSchool, UpdateSchool } from "./superAdmin.validation";

export async function listSchools() {
  const rows = await schools.listSchools();
  return Promise.all(rows.map(async school => sanitizeSchool({
    ...school,
    logo: school.logo ? await signedOwnedMedia(school.logo, school.id, "logos") : null,
    studentCount: await schools.countStudents(school.id),
  })));
}

export async function getSchool(id: string) {
  const school = await schools.findSchool(id);
  if (!school) throw new NotFoundError("School not found");
  return withPrivateLogo(sanitizeSchool(school), school.id);
}

export async function createSchool({ adminEmail, adminPassword, ...profile }: CreateSchool) {
  if (await schools.findUserByEmail(adminEmail)) throw new ConflictError("Admin email already in use");

  const passwordHash = await bcrypt.hash(adminPassword, 10);
  const { school, admin } = await schools.createSchool({
    ...profile,
    name: profile.name,
    code: profile.code ?? null,
    email: profile.email === "" ? null : profile.email,
    websiteUrl: profile.websiteUrl === "" ? null : profile.websiteUrl,
    websiteRevalidateSecret: profile.websiteRevalidateSecret ?? null,
  }, adminEmail, passwordHash);

  if (profile.websiteUrl) invalidatePublicOriginsCache();
  return { school: await withPrivateLogo(sanitizeSchool(school), school.id), admin };
}

export async function updateSchool(id: string, input: UpdateSchool) {
  if (input.websiteUrl) {
    const effectiveCode = input.code ?? (await schools.findSchoolCode(id))?.code;
    if (!effectiveCode) throw new BusinessRuleError("A school code is required before a website can be connected.");
  }

  // The editor never receives the secret. Empty or omitted values keep the current one.
  const { websiteRevalidateSecret, ...profile } = input;
  const school = await schools.updateSchool(id, {
    ...profile,
    email: input.email === "" ? null : input.email,
    websiteUrl: input.websiteUrl === "" ? null : input.websiteUrl,
    ...(websiteRevalidateSecret ? { websiteRevalidateSecret } : {}),
  });

  if ("websiteUrl" in input || input.code !== undefined) invalidatePublicOriginsCache();
  return withPrivateLogo(sanitizeSchool(school), school.id);
}

export async function updateSchoolAccess(id: string, isActive: boolean) {
  const school = await schools.updateSchoolAccess(id, isActive);
  invalidatePublicOriginsCache();
  return school;
}

export function listAdmins(schoolId: string) {
  return schools.listAdmins(schoolId);
}

export async function addAdmin(schoolId: string, { email, password }: AddSchoolAdmin) {
  if (await schools.findUserByEmail(email)) throw new ConflictError("Email already in use");
  if (!await schools.findActiveSchool(schoolId)) throw new NotFoundError("Active school not found");

  const passwordHash = await bcrypt.hash(password, 10);
  return schools.addAdmin(schoolId, email, passwordHash);
}

export async function resetAdminPassword(schoolId: string, userId: string, password: string) {
  await schools.resetAdminPassword(schoolId, userId, await bcrypt.hash(password, 10));
}

export function stats() {
  return schools.stats();
}
