import prisma from "../../../utils/prisma";

export const publicSchoolFilter = { isActive: true, websiteUrl: { not: null } } as const;

export function publicSchoolByIdentifier(identifier: string) {
  return { ...publicSchoolFilter, OR: [{ id: identifier }, { code: identifier.toUpperCase() }] };
}

export function listWebsiteUrls() {
  return prisma.school.findMany({ where: publicSchoolFilter, select: { websiteUrl: true } });
}

export function findWebsiteSettings(schoolId: string) {
  return prisma.school.findUnique({
    where: { id: schoolId },
    select: { websiteUrl: true, websiteRevalidateSecret: true },
  });
}
