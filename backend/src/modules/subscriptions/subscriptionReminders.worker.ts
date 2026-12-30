import { createHash } from 'node:crypto';
import { administrationRecipients, dueSubscriptionReminders, type ReminderCandidate, type ReminderSchedule } from './subscriptionReminders.policy';

export interface ReminderSnapshot extends ReminderSchedule {
  schoolId: string;
  school: { name: string; email: string | null; isActive: boolean; deleteAfter: Date | null; users: { email: string }[] };
}
interface DispatchCandidate extends ReminderCandidate { schoolId: string; recipient: string }
export interface ReminderClaim { id: string; claimExpiresAt: Date }
export interface ReminderStore {
  list(now: Date): Promise<ReminderSnapshot[]>;
  fresh(schoolId: string): Promise<ReminderSnapshot | null>;
  claim(candidate: DispatchCandidate, now: Date): Promise<ReminderClaim | null>;
  finish(claim: ReminderClaim, status: 'SENT' | 'SKIPPED' | 'PENDING' | 'FAILED', now: Date): Promise<void>;
}
export type ReminderSender = (email: { to: string; subject: string; text: string; idempotencyKey: string }) => Promise<void>;
export class ReminderSendError extends Error {
  constructor(readonly retryable: boolean) { super('Subscription reminder provider rejected or did not confirm delivery'); }
}

function listDispatches(s: ReminderSnapshot | null, now: Date): DispatchCandidate[] {
  if (!s || !s.school.isActive || s.school.deleteAfter) return [];
  const recipients = administrationRecipients(s.school.email, s.school.users.map(u => u.email));
  return dueSubscriptionReminders(s, s.school.name, now).flatMap(candidate =>
    recipients.map(recipient => ({ ...candidate, recipient, schoolId: s.schoolId })));
}
function sameDispatch(a: DispatchCandidate, b: DispatchCandidate) {
  return a.schoolId === b.schoolId && a.recipient === b.recipient && a.kind === b.kind && a.periodEnd.getTime() === b.periodEnd.getTime();
}
export function subscriptionReminderIdempotencyKey(c: Pick<DispatchCandidate, 'schoolId' | 'periodEnd' | 'kind' | 'recipient'>) {
  const hash = createHash('sha256').update(JSON.stringify([c.schoolId, c.periodEnd.toISOString(), c.kind, c.recipient])).digest('hex');
  return `zentara-subscription-v1/${hash}`;
}
export async function runSubscriptionReminderWorker(deps: {
  store: ReminderStore;
  send: ReminderSender;
  now?: () => Date;
  logFailure?: (info: { schoolId: string; reminderId?: string; kind: string; stage: string }) => void;
}) {
  const now = deps.now || (() => new Date());
  const stats = { sent: 0, skipped: 0, failed: 0 };
  const schools = await deps.store.list(now());
  for (const school of schools) {
    for (const candidate of listDispatches(school, now())) {
      let claim: ReminderClaim | null = null;
      let stage = 'claim';
      try {
        claim = await deps.store.claim(candidate, now());
        if (!claim) { stats.skipped++; continue; }
        // A super-admin may have renewed, changed dates or deactivated an admin since scanning.
        stage = 'recheck';
        const fresh = listDispatches(await deps.store.fresh(candidate.schoolId), now())
          .find(c => sameDispatch(c, candidate));
        if (!fresh) {
          await deps.store.finish(claim, 'SKIPPED', now()); stats.skipped++; continue;
        }
        // The process may have been paused while refreshing the subscription.
        // Do not send under a lease another worker is now entitled to reclaim.
        if (now() >= claim.claimExpiresAt) { stats.skipped++; continue; }
        stage = 'send';
        await deps.send({ to: fresh.recipient, subject: fresh.subject, text: fresh.text, idempotencyKey: subscriptionReminderIdempotencyKey(fresh) });
        stage = 'record';
        await deps.store.finish(claim, 'SENT', now()); stats.sent++;
      } catch (error) {
        stats.failed++;
        // Never log email, email body, provider response, or provider credentials.
        deps.logFailure?.({ schoolId: candidate.schoolId, reminderId: claim?.id, kind: candidate.kind, stage });
        if (claim && stage !== 'record') {
          try {
            await deps.store.finish(claim, error instanceof ReminderSendError && !error.retryable ? 'FAILED' : 'PENDING', now());
          } catch {
            // Leave lease to expire for retry with same provider idempotency key.
            deps.logFailure?.({ schoolId: candidate.schoolId, reminderId: claim.id, kind: candidate.kind, stage: 'release' });
          }
        }
      }
    }
  }
  return stats;
}
