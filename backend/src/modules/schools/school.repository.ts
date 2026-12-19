import type { Prisma } from "@prisma/client";
import prisma from "../../utils/prisma";

export function findSchool(id: string) {
  return prisma.school.findUnique({ where: { id } });
}

export function updateSchool(id: string, data: Prisma.SchoolUpdateInput) {
  return prisma.school.update({ where: { id }, data });
}

export function findLogo(id: string) {
  return prisma.school.findUnique({ where: { id, deleteAfter: null }, select: { logo: true } });
}

export function saveLogo(id: string, previous: string | null, logo: string | null) {
  return prisma.school.updateMany({ where: { id, deleteAfter: null, logo: previous }, data: { logo } });
}

export async function isLogoReferenced(logo: string) {
  return !!await prisma.school.findFirst({ where: { logo }, select: { id: true } });
}
