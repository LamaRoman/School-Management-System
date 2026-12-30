import type { Request, Response } from 'express';
import { z } from 'zod';
import prisma from '../../utils/prisma';
import { env } from '../../config/env';
import { NotFoundError } from '../../errors/NotFoundError';
import { ForbiddenError } from '../../errors/ForbiddenError';
import { sendSuccess } from '../../shared/http/response';
import { subscriptionRemindersEnabled } from './subscriptionReminders.service';

const positiveNumber = z.string().regex(/^[1-9]\d*$/).transform(Number);
const querySchema = z.object({
  page: positiveNumber.pipe(z.number().int().min(1).max(10_000)).optional().default('1'),
  pageSize: positiveNumber.pipe(z.number().int().min(1).max(50)).optional().default('20'),
}).strict();

/** Only mounted under the Super Admin router; keep a second explicit role check
 * so reminder emails cannot accidentally be exposed by a future route mount. */
export async function history(req: Request, res: Response) {
  res.set('Cache-Control', 'no-store');
  if (req.user?.role !== 'SUPER_ADMIN') throw new ForbiddenError('You do not have permission to perform this action');
  const { page, pageSize } = querySchema.parse(req.query);
  const schoolId = req.params.id;
  if (!await prisma.school.findUnique({ where: { id: schoolId }, select: { id: true } })) {
    throw new NotFoundError('School not found');
  }
  const [total, reminders] = await prisma.$transaction([
    prisma.subscriptionReminder.count({ where: { schoolId } }),
    prisma.subscriptionReminder.findMany({ where: { schoolId }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip: (page - 1) * pageSize, take: pageSize,
      select: { id: true, kind: true, recipient: true, periodEnd: true, status: true, attempts: true, sentAt: true, createdAt: true, updatedAt: true },
    }),
  ]);
  sendSuccess(res, { reminders, page, pageSize, total,
    totalPages: Math.max(1, Math.ceil(total / pageSize)),
    sendingEnabled: subscriptionRemindersEnabled(), deliveryConfigured: !!(env.RESEND_API_KEY && env.RESEND_FROM),
  });
}
