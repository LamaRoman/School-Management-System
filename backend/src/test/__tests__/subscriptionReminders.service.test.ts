// Service guard/transport tests; the Prisma module is mocked before importing,
// so no database client or real provider call is possible in this file.
jest.mock('../../utils/prisma', () => ({ __esModule: true, default: {
  schoolSubscription: { findMany: jest.fn(), findUnique: jest.fn() },
  subscriptionReminder: { findFirst: jest.fn(), createMany: jest.fn(), updateMany: jest.fn() },
} }));
jest.mock('../../config/env', () => ({ env: { NODE_ENV: 'production', RESEND_API_KEY: 'mock-api-key', RESEND_FROM: 'mock@example.test' } }));
jest.mock('../../utils/logger', () => ({ __esModule: true, default: { warn: jest.fn() } }));
import prisma from '../../utils/prisma';
import { env } from '../../config/env';
import { runSubscriptionReminders, sendSubscriptionReminder, subscriptionRemindersEnabled } from '../../modules/subscriptions/subscriptionReminders.service';

import { renderSubscriptionReminderHtml } from '../../modules/subscriptions/subscriptionReminders.email';

const oldFlag = process.env.SUBSCRIPTION_REMINDERS_ENABLED;
const originalFetch = global.fetch;
const content = { to: 'admin@example.test', subject: 'Test', text: 'Mock text', idempotencyKey: 'mock-key' };
let fetchMock: jest.Mock;
beforeEach(() => {
  delete process.env.SUBSCRIPTION_REMINDERS_ENABLED;
  env.NODE_ENV = 'production';
  fetchMock = jest.fn().mockResolvedValue({ ok: true, status: 200 });
  global.fetch = fetchMock;
});
afterEach(() => {
  if (oldFlag === undefined) delete process.env.SUBSCRIPTION_REMINDERS_ENABLED;
  else process.env.SUBSCRIPTION_REMINDERS_ENABLED = oldFlag;
  global.fetch = originalFetch;
  env.NODE_ENV = 'production';
});

test('default disabled and hard-disabled in NODE_ENV=test even with true flag; no Prisma calls or email', async () => {
  expect(subscriptionRemindersEnabled()).toBe(false);
  await expect(sendSubscriptionReminder(content)).rejects.toMatchObject({ retryable: false });
  await runSubscriptionReminders();
  process.env.SUBSCRIPTION_REMINDERS_ENABLED = 'true';
  env.NODE_ENV = 'test';
  expect(subscriptionRemindersEnabled()).toBe(false);
  await runSubscriptionReminders();
  await expect(sendSubscriptionReminder(content)).rejects.toMatchObject({ retryable: false });
  expect(fetchMock).not.toHaveBeenCalled();
  expect(prisma.schoolSubscription.findMany).not.toHaveBeenCalled();
});
test('explicit opt-in uses existing provider configuration and forwards deterministic idempotency key', async () => {
  process.env.SUBSCRIPTION_REMINDERS_ENABLED = 'true';
  expect(subscriptionRemindersEnabled()).toBe(true);
  await sendSubscriptionReminder(content);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(fetchMock.mock.calls[0][0]).toEqual('https://api.resend.com/emails');
  expect(fetchMock.mock.calls[0][1].headers).toMatchObject({ 'Idempotency-Key': content.idempotencyKey, Authorization: 'Bearer mock-api-key' });
  expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ from: 'mock@example.test', to: [content.to], subject: content.subject, text: content.text, html: renderSubscriptionReminderHtml(content.subject, content.text) });
});
test('only transient failures are retried, provider errors are sanitized', async () => {
  process.env.SUBSCRIPTION_REMINDERS_ENABLED = 'true';
  fetchMock.mockResolvedValueOnce({ ok: false, status: 429 }).mockResolvedValueOnce({ ok: false, status: 400 }).mockRejectedValueOnce(new Error('sensitive transport error'));
  await expect(sendSubscriptionReminder(content)).rejects.toMatchObject({ retryable: true });
  await expect(sendSubscriptionReminder(content)).rejects.toMatchObject({ retryable: false });
  await expect(sendSubscriptionReminder(content)).rejects.toMatchObject({ retryable: true, message: 'Subscription reminder provider rejected or did not confirm delivery' });
});
