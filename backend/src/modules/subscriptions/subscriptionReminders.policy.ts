/** Pure notification policy. All comparisons are exact UTC instants. */
export const DAY_MS = 24 * 60 * 60 * 1000;
export const PAID_NOTICE_DAYS = 7;
export const GRACE_NOTICE_DAYS = 2;
export const TRIAL_NOTICE_DAYS = 2;

export type ReminderKind = 'PRE_EXPIRY' | 'GRACE_NEAR_END' | 'GRACE_END' | 'TRIAL_NEAR_END' | 'TRIAL_END';
export type ReminderPlan = 'BASIC' | 'STANDARD' | 'PRO';
export interface ReminderSchedule {
  paidPlan: ReminderPlan | null;
  periodStart: Date | null;
  periodEnd: Date | null;
  graceDays: number;
  trialPlan: ReminderPlan | null;
  trialStart: Date | null;
  trialEnd: Date | null;
  nextPlan: ReminderPlan | null;
  nextPeriodStart: Date | null;
  nextPeriodEnd: Date | null;
}
export interface ReminderCandidate {
  kind: ReminderKind;
  /** For trial reminders this is the trial end, not the paid period end. */
  periodEnd: Date;
  subject: string;
  text: string;
}
const rank: Record<ReminderPlan, number> = { BASIC: 1, STANDARD: 2, PRO: 3 };
function planName(plan: ReminderPlan) {
  return { BASIC: 'Basic', STANDARD: 'Standard', PRO: 'Pro' }[plan];
}
function validInterval(plan: ReminderPlan | null, start: Date | null, end: Date | null) {
  return !!plan && !!start && !!end && Number.isFinite(start.getTime()) && Number.isFinite(end.getTime()) && start < end;
}
function graceEnd(periodEnd: Date, days: number) {
  return new Date(periodEnd.getTime() + Math.max(0, days) * DAY_MS);
}

export function formatNepalInstant(date: Date) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kathmandu', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(date);
  const p = Object.fromEntries(parts.map(x => [x.type, x.value]));
  return `${p.day} ${p.month} ${p.year}, ${p.hour}:${p.minute} (Nepal time)`;
}

function paidPeriod(schedule: ReminderSchedule, now: Date) {
  const scheduled = validInterval(schedule.nextPlan, schedule.nextPeriodStart, schedule.nextPeriodEnd);
  if (scheduled && schedule.nextPeriodStart! <= now) {
    return { plan: schedule.nextPlan!, start: schedule.nextPeriodStart!, end: schedule.nextPeriodEnd! };
  }
  if (!validInterval(schedule.paidPlan, schedule.periodStart, schedule.periodEnd)) return null;
  return { plan: schedule.paidPlan!, start: schedule.periodStart!, end: schedule.periodEnd! };
}
function activeTrial(s: ReminderSchedule, now: Date) {
  return validInterval(s.trialPlan, s.trialStart, s.trialEnd) && s.trialStart! <= now && now < s.trialEnd!;
}
function validPaidAccess(s: ReminderSchedule, now: Date) {
  const paid = paidPeriod(s, now);
  if (!paid || now < paid.start || now >= graceEnd(paid.end, s.graceDays)) return null;
  return paid;
}
function renewalRecorded(s: ReminderSchedule, paidEnd: Date) {
  return validInterval(s.nextPlan, s.nextPeriodStart, s.nextPeriodEnd)
    && s.nextPeriodStart! <= graceEnd(paidEnd, s.graceDays)
    && s.nextPeriodEnd! > paidEnd;
}
const paidFooter = 'If your school has already paid and the renewal has not been recorded yet, please disregard this email. Contact Zentara Shikshya administration if you need assistance.';

/** Returns only the current notification phase(s), never stale missed reminders. */
export function dueSubscriptionReminders(s: ReminderSchedule, schoolName: string, now: Date): ReminderCandidate[] {
  const result: ReminderCandidate[] = [];
  const prefix = `Dear ${schoolName} Administration,\n\n`;
  const paid = paidPeriod(s, now);
  const trial = activeTrial(s, now);
  if (paid && paid.start <= now && !renewalRecorded(s, paid.end)) {
    const end = paid.end;
    const grace = graceEnd(end, s.graceDays);
    const title = `Your Zentara Shikshya ${planName(paid.plan)} subscription`;
    if (now >= grace) {
      let access = 'The subscription grace period has ended. Paid plan access is now restricted to read-only access. Your school data remains intact; renew to restore paid features.';
      if (trial) access = `The paid subscription grace period has ended. Your active ${planName(s.trialPlan!)} trial continues until ${formatNepalInstant(s.trialEnd!)}. After that, access becomes read-only unless a subscription has been renewed.`;
      result.push({ kind: 'GRACE_END', periodEnd: end, subject: `Zentara Shikshya subscription ended`, text: `${prefix}${title} ended on ${formatNepalInstant(end)}.\n${access}\n\n${paidFooter}` });
    } else if (now >= end && now.getTime() >= grace.getTime() - GRACE_NOTICE_DAYS * DAY_MS) {
      result.push({ kind: 'GRACE_NEAR_END', periodEnd: end, subject: 'Zentara Shikshya subscription grace period ending soon', text: `${prefix}${title} ended on ${formatNepalInstant(end)}. The grace period ends on ${formatNepalInstant(grace)}. Please renew before that time to maintain access to your paid plan.\n\n${paidFooter}` });
    } else if (now < end && now.getTime() >= end.getTime() - PAID_NOTICE_DAYS * DAY_MS) {
      result.push({ kind: 'PRE_EXPIRY', periodEnd: end, subject: 'Zentara Shikshya subscription renewal reminder', text: `${prefix}${title} ends on ${formatNepalInstant(end)}. Please arrange payment and renewal to continue using your plan.\n\n${paidFooter}` });
    }
  }

  if (validInterval(s.trialPlan, s.trialStart, s.trialEnd) && s.trialStart! <= now) {
    const end = s.trialEnd!;
    const activePaid = validPaidAccess(s, now >= end ? now : end);
    const trialPlan = s.trialPlan!;
    // The school already purchased the trial features (or higher). No trial warning needed,
    // including when a late sweep catches up after the school renewed.
    if (!activePaid || rank[activePaid.plan] < rank[trialPlan]) {
      const fallback = activePaid
        ? `Your school ${now >= end ? 'has returned' : 'will return'} to the ${planName(activePaid.plan)} paid plan${(now >= end ? now : end) >= activePaid.end ? ' within its remaining grace period' : ''}.`
        : `Your school ${now >= end ? 'has moved' : 'will move'} to read-only access unless you arrange a valid paid subscription.`;
      const title = `Your Zentara Shikshya ${planName(trialPlan)} trial`;
      if (now >= end) {
        result.push({ kind: 'TRIAL_END', periodEnd: end, subject: 'Zentara Shikshya trial ended', text: `${prefix}${title} ended on ${formatNepalInstant(end)}. ${fallback}\nYour school data remains intact. Contact Zentara Shikshya to purchase or upgrade your subscription.` });
      } else if (now.getTime() >= end.getTime() - TRIAL_NOTICE_DAYS * DAY_MS) {
        result.push({ kind: 'TRIAL_NEAR_END', periodEnd: end, subject: 'Zentara Shikshya trial ending soon', text: `${prefix}${title} ends on ${formatNepalInstant(end)}. ${fallback}\nContact Zentara Shikshya if you would like to continue the trial features on a paid plan.` });
      }
    }
  }
  return result;
}

/** School's contact plus active ADMIN users; normalize and deduplicate. */
export function administrationRecipients(schoolEmail: string | null, adminEmails: string[]): string[] {
  return [...new Set([schoolEmail, ...adminEmails].filter((v): v is string => !!v)
    .map(email => email.trim().toLowerCase()).filter(email => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)))];
}
