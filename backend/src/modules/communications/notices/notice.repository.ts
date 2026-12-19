import type { Prisma } from "@prisma/client";
import prisma from "../../../utils/prisma";
import type { UpdateNotice } from "./notice.validation";

const noticeDetails = {
  grade: { select: { id: true, name: true } },
  createdBy: { select: { id: true, email: true, role: true } },
} as const;

function scopedNotice(schoolId: string, id: string) {
  return { id, createdBy: { schoolId } };
}

export function list(schoolId: string, filters: Prisma.NoticeWhereInput) {
  return prisma.notice.findMany({
    where: { ...filters, createdBy: { schoolId } },
    include: noticeDetails,
    orderBy: [{ isPinned: "desc" }, { createdAt: "desc" }],
  });
}

export function find(schoolId: string, id: string) {
  return prisma.notice.findUniqueOrThrow({ where: scopedNotice(schoolId, id), include: noticeDetails });
}

export function findAuthor(schoolId: string, id: string) {
  return prisma.notice.findUniqueOrThrow({ where: scopedNotice(schoolId, id), select: { createdById: true } });
}

export function create(data: Prisma.NoticeCreateInput) {
  return prisma.notice.create({ data, include: noticeDetails });
}

export function update(schoolId: string, id: string, data: UpdateNotice) {
  return prisma.notice.update({ where: scopedNotice(schoolId, id), data, include: noticeDetails });
}

export function remove(schoolId: string, id: string) {
  return prisma.notice.delete({ where: scopedNotice(schoolId, id) });
}
