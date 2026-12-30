import prisma from '../../utils/prisma';
import logger from '../../utils/logger';
import { env } from '../../config/env';
import { DAY_MS } from './subscriptionReminders.policy';
import { renderSubscriptionReminderHtml } from './subscriptionReminders.email';
import { runSubscriptionReminderWorker, ReminderSendError, type ReminderStore, type ReminderSender } from './subscriptionReminders.worker';

const CLAIM_MS = 15 * 60 * 1000;
// Resend idempotency keys are time-limited. Bound ambiguous retries within the provider's window.
const RETRY_WINDOW_MS = 20 * 60 * 60 * 1000;
const MAX_ATTEMPTS = 8;
const includeSchool = { school: { select: { name: true, email: true, isActive: true, deleteAfter: true,
  users: { where: { role: 'ADMIN' as const, isActive: true }, select: { email: true } },
} } };

export function subscriptionRemindersEnabled() {
  return env.NODE_ENV !== 'test' && process.env.SUBSCRIPTION_REMINDERS_ENABLED === 'true';
}

// Internal repository used by the worker and isolated, mock-transport tests.
export const subscriptionReminderStore: ReminderStore = {
  async list(now) {
    const soon = new Date(now.getTime() + 7 * DAY_MS);
    return prisma.schoolSubscription.findMany({
      where: { school: { isActive: true, deleteAfter: null }, OR: [
        { periodEnd: { lte: soon } }, { nextPeriodEnd: { lte: soon } }, { trialEnd: { lte: soon } },
      ] }, include: includeSchool,
    });
  },
  async fresh(schoolId) {
    return prisma.schoolSubscription.findUnique({ where: { schoolId }, include: includeSchool });
  },
  async claim(candidate, now) {
    const key = { schoolId: candidate.schoolId, periodEnd: candidate.periodEnd, kind: candidate.kind, recipient: candidate.recipient };
    let current = await prisma.subscriptionReminder.findFirst({ where: key });
    if (!current) {
      await prisma.subscriptionReminder.createMany({ data: [key], skipDuplicates: true });
      current = await prisma.subscriptionReminder.findFirst({ where: key });
    }
    if (!current || !['PENDING', 'CLAIMED'].includes(current.status)) return null;
    const claimable = { OR: [ { status: 'PENDING' }, { status: 'CLAIMED', claimExpiresAt: { lte: now } } ] };
    if (current.attempts >= MAX_ATTEMPTS || (current.attempts > 0 && now.getTime() >= current.createdAt.getTime() + RETRY_WINDOW_MS)) {
      await prisma.subscriptionReminder.updateMany({ where: { id: current.id, ...claimable }, data: { status: 'FAILED', claimExpiresAt: null } });
      return null;
    }
    const claimExpiresAt = new Date(now.getTime() + CLAIM_MS);
    const acquired = await prisma.subscriptionReminder.updateMany({
      where: { id: current.id, attempts: current.attempts, ...claimable },
      data: { status: 'CLAIMED', claimExpiresAt, attempts: { increment: 1 } },
    });
    return acquired.count === 1 ? { id: current.id, claimExpiresAt } : null;
  },
  async finish(claim, status, now) {
    // Fencing: an old worker cannot overwrite a later claim or its result.
    await prisma.subscriptionReminder.updateMany({
      where: { id: claim.id, status: 'CLAIMED', claimExpiresAt: claim.claimExpiresAt },
      data: { status, claimExpiresAt: null, ...(status === 'SENT' ? { sentAt: now } : {}) },
    });
  },
};

export const sendSubscriptionReminder: ReminderSender = async ({ to, subject, text, idempotencyKey }) => {
  // This transport cannot send unless the explicit opt-in flag is present.
  if (!subscriptionRemindersEnabled() || !env.RESEND_API_KEY || !env.RESEND_FROM) throw new ReminderSendError(false);
  try {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST', headers: {
        Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json', 'Idempotency-Key': idempotencyKey,
      },
      body: JSON.stringify({ from: env.RESEND_FROM, to: [to], subject, text, html: renderSubscriptionReminderHtml(subject, text) }),
      signal: AbortSignal.timeout(5_000),
    });
    if (!response.ok) throw new ReminderSendError(response.status === 408 || response.status === 429 || response.status >= 500);
  } catch (error) {
    if (error instanceof ReminderSendError) throw error;
    throw new ReminderSendError(true);
  }
};

export async function runSubscriptionReminders() {
  if (!subscriptionRemindersEnabled()) return;
  if (!env.RESEND_API_KEY || !env.RESEND_FROM) {
    logger.warn('Subscription reminders enabled but email delivery is not configured');
    return;
  }
  return runSubscriptionReminderWorker({ store: subscriptionReminderStore, send: sendSubscriptionReminder,
    logFailure: details => logger.warn(details, 'Subscription reminder failed') });
}
