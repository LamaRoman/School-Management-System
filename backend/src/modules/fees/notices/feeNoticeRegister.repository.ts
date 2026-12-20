import { Prisma } from "@prisma/client";
import prisma from "../../../utils/prisma";

export function listNoticeStudents(sectionId: string) {
  return prisma.student.findMany({
    where: { sectionId, status: "ACTIVE", isActive: true }, select: { id: true }, orderBy: [{ rollNo: "asc" }, { id: "asc" }],
  });
}

export function findNoticeForChange(tx: Prisma.TransactionClient, id: string, schoolId: string) {
  return tx.feeNotice.findFirst({ where: { id: id, schoolId } });
}

export function createNoticeRevision(tx: Prisma.TransactionClient, data: Prisma.FeeNoticeRevisionUncheckedCreateInput) {
  return tx.feeNoticeRevision.create({ data: data });
}

export function recordNoticeAudit(tx: Prisma.TransactionClient, data: Prisma.AuditLogUncheckedCreateInput) {
  return tx.auditLog.create({ data: data });
}

export function applyNoticeChange(tx: Prisma.TransactionClient, id: string, schoolId: string, data: Prisma.FeeNoticeUncheckedUpdateInput) {
  return tx.feeNotice.update({
    where: { id, schoolId }, data,
    select: { reference: true, version: true, cancelledAt: true },
  });
}

export function findNoticeHistory(tx: Prisma.TransactionClient, schoolId: string, id: string) {
  return tx.feeNotice.findFirst({
    where: { schoolId, id: id },
    select: {
      issuedAt: true, issuedBy: true,
      history: { orderBy: { version: "desc" } },
      payments: { select: { receiptNumber: true, noticeVersion: true, amount: true, paymentDate: true, deletedAt: true, externalReceipt: true },
        orderBy: { createdAt: "desc" } },
    },
  });
}

export function listNoticeRegister(tx: Prisma.TransactionClient, where: Prisma.FeeNoticeWhereInput, take: number) {
  return tx.feeNotice.findMany({
    where: where,
    orderBy: { id: "desc" }, take: take,
    select: { id: true, reference: true, version: true, studentId: true, month: true, snapshot: true, cancelledAt: true, dueDate: true },
  });
}
