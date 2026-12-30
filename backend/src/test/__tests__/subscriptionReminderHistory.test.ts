import request from 'supertest';
import { app, fixturePrisma as db, cleanDatabase, disconnectDatabase, createTestSchool, createTestUser, loginAs, authHeader } from '../helpers';
import { DAY_MS } from '../../modules/subscriptions/subscriptionReminders.policy';
import { runSubscriptionReminders, subscriptionReminderStore } from '../../modules/subscriptions/subscriptionReminders.service';
import { ReminderSendError, runSubscriptionReminderWorker, type ReminderSender } from '../../modules/subscriptions/subscriptionReminders.worker';

// The suite uses the real database store/HTTP route but a synthetic sender that
// never calls fetch or Resend. Test env remains hard-disabled throughout.
describe('school subscription reminder lifecycle and Super Admin history API', () => {
  let schoolId: string, renewedId: string;
  let saToken: string, adminToken: string, teacherToken: string, accountantToken: string, otherToken: string, parentToken: string;
  const now = new Date();
  const end = new Date(now.getTime() + 7 * DAY_MS);
  const at = (days: number, extra = 0) => new Date(end.getTime() + days * DAY_MS + extra);
  const paidStart = at(-30);
  const path = () => `/super-admin/schools/${schoolId}/subscription/reminders`;
  const sweep = (send: ReminderSender, t = now) => runSubscriptionReminderWorker({ store: subscriptionReminderStore, send, now: () => t });
  const records = () => db.subscriptionReminder.findMany({ where: { schoolId }, orderBy: { kind: 'asc' } });
  beforeAll(async () => {
    await cleanDatabase();
    const school = await createTestSchool({ name: 'Synthetic Reminder School', code: 'REMINDQ', withoutSubscription: true }); schoolId = school.id;
    await db.school.update({ where: { id: schoolId }, data: { email: 'ADMIN@reminder.example.test' } });
    const renewed = await createTestSchool({ name: 'Already Renewed QA', code: 'RENEWQ', withoutSubscription: true }); renewedId = renewed.id;
    await db.school.update({ where: { id: renewedId }, data: { email: 'renewed@reminder.example.test' } });
    await db.schoolSubscription.create({ data: { schoolId, paidPlan: 'STANDARD', periodStart: paidStart, periodEnd: end, graceDays: 7, maxPlanEver: 'STANDARD' } });
    await db.schoolSubscription.create({ data: { schoolId: renewedId, paidPlan: 'STANDARD', periodStart: paidStart, periodEnd: end, nextPlan: 'PRO', nextPeriodStart: end, nextPeriodEnd: at(31), graceDays: 7, maxPlanEver: 'STANDARD' } });
    const admin = await createTestUser(schoolId, 'ADMIN', { email: 'admin@reminder.example.test' });
    await createTestUser(schoolId, 'ADMIN', { email: 'head@reminder.example.test' });
    await createTestUser(schoolId, 'ADMIN', { email: 'inactive@reminder.example.test', isActive: false });
    const teacher = await createTestUser(schoolId, 'TEACHER', { email: 'teacher@reminder.example.test' });
    const accountant = await createTestUser(schoolId, 'ACCOUNTANT', { email: 'accountant@reminder.example.test' });
    const parent = await createTestUser(schoolId, 'PARENT', { email: 'parent@reminder.example.test' });
    await db.user.update({ where: { id: parent.id }, data: { parentPortalEnabled: true, needsManualPasswordSetup: false } });
    const other = await createTestUser(renewedId, 'ADMIN', { email: 'foreign@reminder.example.test' });
    const superAdmin = await createTestUser(null, 'SUPER_ADMIN', { email: 'owner@reminder.example.test' });
    const token = async (email: string) => authHeader((await loginAs(email)).token);
    [saToken, adminToken, teacherToken, accountantToken, otherToken, parentToken] = await Promise.all([superAdmin, admin, teacher, accountant, other, parent].map(u => token(u.email)));
  });
  afterAll(async () => { await cleanDatabase(); await disconnectDatabase(); });

  it('simulates exactly the three paid reminder phases with real durable claims; retries use same key; renewal stops notices', async () => {
    expect(await runSubscriptionReminders()).toBeUndefined(); // disabled test scheduler, no real emails
    const accepted: Parameters<ReminderSender>[0][] = [];
    let retry = true;
    const send = jest.fn(async (message: Parameters<ReminderSender>[0]) => {
      if (message.to === 'head@reminder.example.test' && retry) { retry = false; throw new ReminderSendError(true); }
      accepted.push(message);
    });
    await sweep(send, at(-7, -1));
    expect(send).not.toHaveBeenCalled();
    await sweep(send, at(-7));
    const first = await records();
    expect(first).toHaveLength(2);
    expect(first.map(r => r.status).sort()).toEqual(['PENDING', 'SENT']);
    await Promise.all([sweep(send, at(-7)), sweep(send, at(-7))]);
    expect(send).toHaveBeenCalledTimes(3); // one transient retry plus two accepted recipients
    const heads = send.mock.calls.filter(([m]) => m.to === 'head@reminder.example.test');
    expect(heads[0][0].idempotencyKey).toEqual(heads[1][0].idempotencyKey);
    expect(accepted).toHaveLength(2);
    expect(accepted.map(x => x.to).sort()).toEqual(['admin@reminder.example.test', 'head@reminder.example.test']);
    expect(accepted[0].text).toContain('already paid');
    await sweep(send, at(0));
    await sweep(send, at(5, -1));
    expect(accepted).toHaveLength(2);
    await sweep(send, at(5));
    expect(accepted).toHaveLength(4);
    await sweep(send, at(7, -1));
    expect(accepted).toHaveLength(4);
    await sweep(send, at(7));
    await sweep(send, at(7, 1));
    expect(accepted).toHaveLength(6);
    expect(accepted.at(-1)?.text).toContain('read-only access');
    expect(accepted.every(x => x.to.endsWith('@reminder.example.test'))).toBe(true);
    const final = await records();
    expect(final).toHaveLength(6);
    expect(final.every(x => x.status === 'SENT' && !!x.sentAt)).toBe(true);
    expect(final.find(r => r.kind === 'PRE_EXPIRY' && r.recipient.startsWith('head'))?.attempts).toBe(2);
    expect(await db.subscriptionReminder.count({ where: { schoolId: renewedId } })).toBe(0);
  });

  it('history endpoint returns only selected school, provider acceptance timestamp, attempts and bounded deterministic pages', async () => {
    // A synthetic different-school record proves isolation even for a Super Admin history query.
    await db.subscriptionReminder.create({ data: { schoolId: renewedId, kind: 'GRACE_END', periodEnd: end, recipient: 'other-only@reminder.example.test', status: 'FAILED', attempts: 1 } });
    const p1 = await request(app).get(`${path()}?page=1&pageSize=2`).set('Authorization', saToken).expect(200);
    const p2 = await request(app).get(`${path()}?page=2&pageSize=2`).set('Authorization', saToken).expect(200);
    const p3 = await request(app).get(`${path()}?page=3&pageSize=2`).set('Authorization', saToken).expect(200);
    expect(p1.headers['cache-control']).toBe('no-store');
    expect(p1.body.data).toMatchObject({ page: 1, pageSize: 2, total: 6, totalPages: 3, sendingEnabled: false });
    const rows = [p1, p2, p3].flatMap(p => p.body.data.reminders);
    expect(new Set(rows.map(r => r.id)).size).toBe(6);
    expect(rows.every(r => r.recipient === 'admin@reminder.example.test' || r.recipient === 'head@reminder.example.test')).toBe(true);
    expect(rows.every(r => r.status === 'SENT' && r.sentAt && r.attempts > 0 && r.createdAt && r.updatedAt)).toBe(true);
    expect(rows[0]).not.toHaveProperty('claimExpiresAt');
    expect(rows[0]).not.toHaveProperty('providerMessageId');
    expect(rows[0]).not.toHaveProperty('deliveredAt');
    const defaults = await request(app).get(path()).set('Authorization', saToken).expect(200);
    expect(defaults.body.data).toMatchObject({ page: 1, pageSize: 20, total: 6 });
    const foreign = await request(app).get(`/super-admin/schools/${renewedId}/subscription/reminders`).set('Authorization', saToken).expect(200);
    expect(foreign.body.data.total).toBe(1);
    expect(foreign.body.data.reminders[0]).toMatchObject({ status: 'FAILED', recipient: 'other-only@reminder.example.test' });
    await request(app).get(`${path()}?page=0`).set('Authorization', saToken).expect(400);
    await request(app).get(`${path()}?pageSize=51`).set('Authorization', saToken).expect(400);
    await request(app).get('/super-admin/schools/nonexistent-school/subscription/reminders').set('Authorization', saToken).expect(404);
  });

  it('only Super Admin sees reminder history; active school and foreign roles cannot access the endpoint', async () => {
    await request(app).get(path()).expect(401);
    for (const token of [adminToken, teacherToken, accountantToken, parentToken, otherToken]) {
      const response = await request(app).get(path()).set('Authorization', token).expect(403);
      expect(JSON.stringify(response.body)).not.toContain('@reminder.example.test');
      expect(response.body.data).toBeUndefined();
    }
    const own = await request(app).get('/school/subscription').set('Authorization', adminToken).expect(200);
    expect(own.body.data).not.toHaveProperty('reminders');
    expect(JSON.stringify(own.body.data)).not.toContain('@reminder.example.test');
  });
});
