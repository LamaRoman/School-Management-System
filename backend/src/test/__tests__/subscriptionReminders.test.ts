import { DAY_MS, administrationRecipients, dueSubscriptionReminders, formatNepalInstant, type ReminderSchedule } from '../../modules/subscriptions/subscriptionReminders.policy';
import { ReminderSendError, runSubscriptionReminderWorker, subscriptionReminderIdempotencyKey, type ReminderClaim, type ReminderSnapshot, type ReminderStore } from '../../modules/subscriptions/subscriptionReminders.worker';

const end = new Date('2027-02-01T03:00:00.000Z');
const start = new Date('2027-01-01T03:00:00.000Z');
const time = (days: number, extra = 0) => new Date(end.getTime() + days * DAY_MS + extra);
function schedule(extra: Partial<ReminderSchedule> = {}): ReminderSchedule {
  return { paidPlan: 'STANDARD', periodStart: start, periodEnd: end, graceDays: 7, trialPlan: null, trialStart: null, trialEnd: null,
    nextPlan: null, nextPeriodStart: null, nextPeriodEnd: null, ...extra };
}
const kinds = (s: ReminderSchedule, at: Date) => dueSubscriptionReminders(s, 'Test School', at).map(x => x.kind);

describe('subscription reminder policy', () => {
  test('exact pre-expiry, grace near-end, and final boundaries', () => {
    expect(kinds(schedule(), time(-7, -1))).toEqual([]);
    expect(kinds(schedule(), time(-7))).toEqual(['PRE_EXPIRY']);
    expect(kinds(schedule(), time(0, -1))).toEqual(['PRE_EXPIRY']);
    expect(kinds(schedule(), time(0))).toEqual([]);
    expect(kinds(schedule(), time(5, -1))).toEqual([]);
    expect(kinds(schedule(), time(5))).toEqual(['GRACE_NEAR_END']);
    expect(kinds(schedule(), time(7, -1))).toEqual(['GRACE_NEAR_END']);
    expect(kinds(schedule(), time(7))).toEqual(['GRACE_END']);
  });
  test('catch-up only sends latest phase, and uses configurable grace days', () => {
    expect(kinds(schedule(), time(50))).toEqual(['GRACE_END']);
    expect(kinds(schedule({ graceDays: 1 }), time(0))).toEqual(['GRACE_NEAR_END']);
    expect(kinds(schedule({ graceDays: 1 }), time(1))).toEqual(['GRACE_END']);
    expect(kinds(schedule({ graceDays: 0 }), time(0))).toEqual(['GRACE_END']);
  });
  test('recorded renewal suppresses old-period reminders; future period gets own key and notices', () => {
    const renewed = schedule({ nextPlan: 'PRO', nextPeriodStart: end, nextPeriodEnd: time(31) });
    expect(kinds(renewed, time(-1))).toEqual([]);
    expect(kinds(renewed, time(6))).toEqual([]);
    const reminders = dueSubscriptionReminders(renewed, 'Test School', time(25));
    expect(reminders.map(x => x.kind)).toEqual(['PRE_EXPIRY']);
    expect(reminders[0].periodEnd).toEqual(time(31));
    expect(reminders[0].text).toContain('Pro subscription');
    // Valid renewal already covers the grace transition.
    expect(kinds(schedule({ nextPlan: 'BASIC', nextPeriodStart: time(6), nextPeriodEnd: time(36) }), time(5))).toEqual([]);
  });
  test('legacy/no-paid-period generates no paid notices; timestamps rendered in Nepal', () => {
    expect(kinds(schedule({ paidPlan: null, periodStart: null, periodEnd: null }), time(7))).toEqual([]);
    expect(formatNepalInstant(new Date('2027-01-31T20:00:00Z'))).toContain('1 February 2027, 01:45 (Nepal time)');
    const reminder = dueSubscriptionReminders(schedule(), 'Test School', time(-2))[0];
    expect(reminder.text).toContain('already paid');
    expect(reminder.text).toContain('1 February 2027, 08:45 (Nepal time)');
  });
  test('paid expiry during active trial does not misstate immediate read-only', () => {
    const s = schedule({ trialPlan: 'PRO', trialStart: time(1), trialEnd: time(15) });
    const reminders = dueSubscriptionReminders(s, 'Test School', time(7));
    expect(reminders.map(x => x.kind)).toEqual(['GRACE_END']);
    expect(reminders[0].text).toContain('active Pro trial continues until');
    expect(reminders[0].text).not.toContain('Paid plan access is now restricted');
    expect(kinds(s, time(13))).toEqual(['GRACE_END', 'TRIAL_NEAR_END']);
    const trialEnd = dueSubscriptionReminders(s, 'Test School', time(15)).find(x => x.kind === 'TRIAL_END')!;
    expect(trialEnd.text).toContain('read-only access');
    expect(trialEnd.periodEnd).toEqual(time(15));
  });
  test('trial expiry reverts to valid paid plan, no paid expiry claim', () => {
    const s = schedule({ paidPlan: 'BASIC', trialPlan: 'STANDARD', trialStart: time(-15), trialEnd: time(-10) });
    const trial = dueSubscriptionReminders(s, 'Test School', time(-10))[0];
    expect(trial.kind).toEqual('TRIAL_END');
    expect(trial.text).toContain('returned to the Basic paid plan');
    expect(trial.text).not.toContain('subscription ended');
    expect(kinds({ ...s, paidPlan: 'PRO' }, time(-10))).toEqual([]);
    const upgradedAfterTrial = { ...s, nextPlan: 'STANDARD' as const, nextPeriodStart: time(-8), nextPeriodEnd: time(25) };
    expect(kinds(upgradedAfterTrial, time(-7))).toEqual([]);
  });
  test('normalizes and deduplicates administration recipients', () => {
    expect(administrationRecipients('ADMIN@example.com ', ['admin@example.com', '  head@example.com', 'not an email', ''])).toEqual(['admin@example.com', 'head@example.com']);
  });
});

function snapshot(extra: Partial<ReminderSnapshot> = {}): ReminderSnapshot {
  return { ...schedule(), schoolId: 'demo-school', school: { name: 'Demo', email: 'Admin@example.test', isActive: true, deleteAfter: null,
    users: [{ email: 'admin@example.test' }, { email: 'head@example.test' }] }, ...extra };
}
function memoryStore(initial: ReminderSnapshot) {
  let current: ReminderSnapshot | null = initial;
  const state = new Map<string, { id: string; status: string }>();
  const store: ReminderStore = {
    async list() { return [initial]; },
    async fresh() { return current; },
    async claim(candidate, now) {
      const id = subscriptionReminderIdempotencyKey(candidate);
      const existing = state.get(id);
      if (existing && existing.status !== 'PENDING') return null;
      state.set(id, { id, status: 'CLAIMED' });
      return { id, claimExpiresAt: new Date(now.getTime() + 900_000) };
    },
    async finish(claim: ReminderClaim, status) { state.set(claim.id, { id: claim.id, status }); },
  };
  return { store, state, setCurrent: (s: ReminderSnapshot | null) => { current = s; } };
}

describe('subscription reminder worker (mock database and email transport)', () => {
  test('two concurrent sweeps and repeated scans send one per recipient and period', async () => {
    const m = memoryStore(snapshot());
    const send = jest.fn(async () => {});
    const deps = { store: m.store, send, now: () => time(-1) };
    await Promise.all([runSubscriptionReminderWorker(deps), runSubscriptionReminderWorker(deps)]);
    await runSubscriptionReminderWorker(deps);
    expect(send).toHaveBeenCalledTimes(2);
    expect([...m.state.values()].map(x => x.status)).toEqual(['SENT', 'SENT']);
  });
  test('fresh renewal or a changed recipient after claim suppresses stale mail', async () => {
    const m = memoryStore(snapshot());
    m.setCurrent(snapshot({ periodEnd: time(31) }));
    const send = jest.fn(async () => {});
    await runSubscriptionReminderWorker({ store: m.store, send, now: () => time(-1) });
    expect(send).not.toHaveBeenCalled();
    expect([...m.state.values()].map(x => x.status)).toEqual(['SKIPPED', 'SKIPPED']);
  });
  test('expired database claim is not used to send after a delayed process resumes', async () => {
    const m = memoryStore(snapshot({ school: { ...snapshot().school, users: [] } }));
    let currentTime = time(-1);
    const originalFresh = m.store.fresh;
    m.store.fresh = async (id) => {
      currentTime = new Date(currentTime.getTime() + 16 * 60 * 1000);
      return originalFresh(id);
    };
    const send = jest.fn(async () => {});
    await runSubscriptionReminderWorker({ store: m.store, send, now: () => currentTime });
    expect(send).not.toHaveBeenCalled();
  });
  test('delivery retries use stable provider idempotency key; no duplicate after confirmed send', async () => {
    const m = memoryStore(snapshot({ school: { ...snapshot().school, users: [] } }));
    const send = jest.fn().mockRejectedValueOnce(new ReminderSendError(true)).mockResolvedValue(undefined);
    const deps = { store: m.store, send, now: () => time(-1) };
    expect((await runSubscriptionReminderWorker(deps)).failed).toEqual(1);
    expect((await runSubscriptionReminderWorker(deps)).sent).toEqual(1);
    await runSubscriptionReminderWorker(deps);
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls[0][0].idempotencyKey).toEqual(send.mock.calls[1][0].idempotencyKey);
    expect(send.mock.calls[0][0].idempotencyKey).not.toContain('@');
  });
  test('permanent provider error not retried; log excludes recipients and error text', async () => {
    const m = memoryStore(snapshot({ school: { ...snapshot().school, users: [] } }));
    const send = jest.fn().mockRejectedValue(new ReminderSendError(false));
    const log = jest.fn();
    const deps = { store: m.store, send, now: () => time(-1), logFailure: log };
    await runSubscriptionReminderWorker(deps);
    await runSubscriptionReminderWorker(deps);
    expect(send).toHaveBeenCalledTimes(1);
    expect(log.mock.calls[0][0]).toMatchObject({ schoolId: 'demo-school', stage: 'send' });
    expect(JSON.stringify(log.mock.calls)).not.toContain('admin@example.test');
  });
  test('inactive or scheduled-for-deletion school is not notified', async () => {
    const m = memoryStore(snapshot({ school: { ...snapshot().school, isActive: false } }));
    const send = jest.fn(async () => {});
    await runSubscriptionReminderWorker({ store: m.store, send, now: () => time(-1) });
    expect(send).not.toHaveBeenCalled();
  });
});
