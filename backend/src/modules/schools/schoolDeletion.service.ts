import { AppError } from "../../errors/errorHandler";
import logger from "../../utils/logger";
import prisma from "../../utils/prisma";
import { invalidatePublicOriginsCache } from "../communications/publicOrigins.service";
import { purgeSchoolUploads } from "../upload/upload.service";

const RETENTION_MS = 14 * 24 * 60 * 60 * 1000;

export async function scheduleSchoolDeletion(schoolId: string, now = new Date()) {
  const deleteAfter = await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM schools WHERE id = ${schoolId} FOR UPDATE`;
    const school = await tx.school.findUnique({ where: { id: schoolId }, select: { deleteAfter: true } });
    if (!school) throw new AppError("School not found", 404);
    if (school.deleteAfter) return school.deleteAfter;

    const deadline = new Date(now.getTime() + RETENTION_MS);
    await tx.school.update({ where: { id: schoolId }, data: { isActive: false, deleteAfter: deadline } });
    await tx.user.updateMany({
      where: { schoolId }, data: { isActive: false, sessionVersion: { increment: 1 } },
    });
    await tx.refreshToken.deleteMany({ where: { user: { schoolId } } });
    return deadline;
  });
  invalidatePublicOriginsCache();
  return deleteAfter;
}

export async function purgeDueSchools(now = new Date()) {
  const due = await prisma.school.findMany({
    where: { isActive: false, deleteAfter: { lte: now } },
    orderBy: { deleteAfter: "asc" },
    select: { id: true, logo: true },
  });
  for (const { id: schoolId, logo } of due) {
    try {
      const [gallery, announcements, students] = await Promise.all([
        prisma.galleryPhoto.findFirst({ where: { schoolId, storageType: "s3" }, select: { id: true } }),
        prisma.announcement.findFirst({ where: { schoolId, storageType: "s3" }, select: { id: true } }),
        prisma.student.findFirst({
          where: { photo: { contains: ".amazonaws.com/" }, section: { grade: { academicYear: { schoolId } } } },
          select: { id: true },
        }),
      ]);
      // Keep the school queued if storage deletion fails so the next run can retry it.
      await purgeSchoolUploads(schoolId, Boolean(logo?.includes(".amazonaws.com/") || gallery || announcements || students));

      const purged = await prisma.$transaction(async tx => {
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
        await tx.feePayment.deleteMany({ where: { academicYear: { schoolId } } });
        await tx.feeNotice.deleteMany({ where: { schoolId } });
        await tx.bankReconciliationMatch.deleteMany({ where: { schoolId } });
        await tx.stockDocument.deleteMany({ where: { schoolId } });
        await tx.accountingJournal.deleteMany({ where: { schoolId } });
        await tx.school.delete({ where: { id: schoolId } });
        return true;
      }, { timeout: 60_000 });
      if (purged) logger.info({ schoolId }, "School permanently deleted");
    } catch (err) {
      logger.error({ err, schoolId }, "School deletion failed and will be retried");
    }
  }
}
