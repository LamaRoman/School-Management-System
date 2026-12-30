import { PrismaClient } from "@prisma/client";
import { env } from "../../config/env";
import { NotFoundError } from "../../errors/NotFoundError";
import prisma from "../../utils/prisma";
import { inSchoolTransaction } from "./schoolTransaction";

// Staging can give the deletion worker only the grants needed for its job.
const purgeDb = env.SCHOOL_PURGE_DATABASE_URL
  ? new PrismaClient({ datasources: { db: { url: env.SCHOOL_PURGE_DATABASE_URL } } })
  : prisma;

export function disconnectPurgeDatabase() {
  return purgeDb === prisma ? Promise.resolve() : purgeDb.$disconnect();
}

export function schedule(schoolId: string, deadline: Date) {
  return prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM schools WHERE id = ${schoolId} FOR UPDATE`;
    const school = await tx.school.findUnique({ where: { id: schoolId }, select: { deleteAfter: true } });
    if (!school) throw new NotFoundError("School not found");
    if (school.deleteAfter) return school.deleteAfter;

    await tx.school.update({ where: { id: schoolId }, data: { isActive: false, deleteAfter: deadline } });
    await tx.user.updateMany({
      where: { schoolId }, data: { isActive: false, sessionVersion: { increment: 1 } },
    });
    await tx.refreshToken.deleteMany({ where: { user: { schoolId } } });
    return deadline;
  });
}

export function findDueSchools(now: Date) {
  return purgeDb.school.findMany({
    where: { isActive: false, deleteAfter: { lte: now } },
    orderBy: { deleteAfter: "asc" },
    select: { id: true, logo: true },
  });
}

export async function hasStoredUploads(schoolId: string) {
  const [gallery, announcements, students] = await Promise.all([
    purgeDb.galleryPhoto.findFirst({ where: { schoolId, storageType: "s3" }, select: { id: true } }),
    purgeDb.announcement.findFirst({ where: { schoolId, storageType: "s3" }, select: { id: true } }),
    purgeDb.student.findFirst({
      where: { photo: { contains: ".amazonaws.com/" }, section: { grade: { academicYear: { schoolId } } } },
      select: { id: true },
    }),
  ]);
  return Boolean(gallery || announcements || students);
}

export function purge(schoolId: string, now: Date) {
  return inSchoolTransaction(schoolId, async tx => {
    await tx.$queryRaw`SELECT id FROM schools WHERE id = ${schoolId} FOR UPDATE`;
    const school = await tx.school.findFirst({
      where: { id: schoolId, isActive: false, deleteAfter: { lte: now } }, select: { id: true },
    });
    if (!school) return false;
    const users = await tx.user.findMany({ where: { schoolId }, select: { id: true, email: true } });
    await tx.tokenBlocklist.deleteMany({ where: { userId: { in: users.map(user => user.id) } } });
    await tx.loginAttempt.deleteMany({
      where: { email: { in: users.map(user => user.email.toLowerCase()), mode: "insensitive" } },
    });

    // Receipts and voucher creators are protected by restrictive foreign keys
    // during regular use. Remove those dependents before cascading the tenant.
    await tx.parentPaymentProof.deleteMany({ where: { schoolId } });
    await tx.parentReportOverride.deleteMany({ where: { schoolId } });
    await tx.feePayment.deleteMany({ where: { academicYear: { schoolId } } });
    await tx.feeNotice.deleteMany({ where: { schoolId } });
    await tx.bankReconciliationMatch.deleteMany({ where: { schoolId } });
    await tx.stockDocument.deleteMany({ where: { schoolId } });
    await tx.accountingJournal.deleteMany({ where: { schoolId } });
    await tx.school.delete({ where: { id: schoolId } });
    return true;
  }, { timeout: 60_000 }, purgeDb);
}
