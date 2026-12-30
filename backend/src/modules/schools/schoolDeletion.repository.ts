import { PrismaClient, type Prisma } from "@prisma/client";
import { env } from "../../config/env";
import { ConflictError } from "../../errors/ConflictError";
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
      where: { schoolId }, data: { sessionVersion: { increment: 1 } },
    });
    await tx.refreshToken.deleteMany({ where: { user: { schoolId } } });
    return deadline;
  });
}

// Keep the school suspended on cancellation; never blindly reactivate accounts.
export function cancel(schoolId: string, clock = () => new Date()) {
  return prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM schools WHERE id = ${schoolId} FOR UPDATE`;
    const school = await tx.school.findUnique({ where: { id: schoolId }, select: { deleteAfter: true } });
    if (!school) throw new NotFoundError("School not found");
    if (!school.deleteAfter || school.deleteAfter <= clock()) throw new ConflictError("Deletion cannot be withdrawn after its deadline, or when none is scheduled.");
    return tx.school.update({ where: { id: schoolId }, data: { deleteAfter: null, isActive: false }, select: { isActive: true, deleteAfter: true } });
  });
}

export function expedite(schoolId: string, clock = () => new Date()) {
  return prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM schools WHERE id = ${schoolId} FOR UPDATE`;
    const school = await tx.school.findUnique({ where: { id: schoolId }, select: { deleteAfter: true } });
    if (!school) throw new NotFoundError("School not found");
    if (!school.deleteAfter) throw new ConflictError("Schedule school deletion before requesting immediate deletion.");
    const now = clock();
    if (school.deleteAfter <= now) return school.deleteAfter;
    await tx.school.update({ where: { id: schoolId }, data: { deleteAfter: now, isActive: false } });
    return now;
  });
}

export function findDueSchools(now: Date) {
  return purgeDb.school.findMany({
    where: { isActive: false, deleteAfter: { lte: now } },
    orderBy: { deleteAfter: "asc" },
    select: { id: true, logo: true },
  });
}

async function hasStoredUploads(schoolId: string, tx: Prisma.TransactionClient) {
  const [gallery, announcements, students] = await Promise.all([
    tx.galleryPhoto.findFirst({ where: { schoolId, storageType: "s3" }, select: { id: true } }),
    tx.announcement.findFirst({ where: { schoolId, storageType: "s3" }, select: { id: true } }),
    tx.student.findFirst({
      where: { photo: { contains: ".amazonaws.com/" }, section: { grade: { academicYear: { schoolId } } } },
      select: { id: true },
    }),
  ]);
  return Boolean(gallery || announcements || students);
}

export function purge(schoolId: string, now: Date, cleanUploads?: (schoolId: string, requiresStorage: boolean) => Promise<void>) {
  return inSchoolTransaction(schoolId, async tx => {
    await tx.$queryRaw`SELECT id FROM schools WHERE id = ${schoolId} FOR UPDATE`;
    const school = await tx.school.findFirst({
      where: { id: schoolId, isActive: false, deleteAfter: { lte: now } }, select: { id: true, logo: true },
    });
    if (!school) return false;
    // Recheck eligibility under the same row lock before touching storage.
    if (cleanUploads) await cleanUploads(schoolId, Boolean(school.logo?.includes(".amazonaws.com/") || await hasStoredUploads(schoolId, tx)));
    const users = await tx.user.findMany({ where: { schoolId }, select: { id: true, email: true } });
    await tx.tokenBlocklist.deleteMany({ where: { userId: { in: users.map(user => user.id) } } });
    await tx.loginAttempt.deleteMany({
      where: { email: { in: users.map(user => user.email.toLowerCase()), mode: "insensitive" } },
    });

    // Receipts and voucher creators are protected by restrictive foreign keys
    // during regular use. Remove those dependents before cascading the tenant.
    await tx.$executeRaw`DELETE FROM parent_fee_notice_deliveries WHERE school_id=${schoolId}`;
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
