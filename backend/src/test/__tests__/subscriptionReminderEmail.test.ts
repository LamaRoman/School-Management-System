import { dueSubscriptionReminders } from '../../modules/subscriptions/subscriptionReminders.policy';
import { renderSubscriptionReminderHtml } from '../../modules/subscriptions/subscriptionReminders.email';

const start = new Date('2027-01-01T03:00:00Z'), end = new Date('2027-02-01T03:00:00Z');
const schedule = { paidPlan: 'STANDARD' as const, periodStart: start, periodEnd: end, graceDays: 7, trialPlan: null, trialStart: null, trialEnd: null, nextPlan: null, nextPeriodStart: null, nextPeriodEnd: null };
const title = 'Synthetic Reminder School';
const bodyText = (html: string) => html.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, '\'');

test.each([['2027-01-25T03:00:00Z', 'Renewal reminder'], ['2027-02-06T03:00:00Z', 'Grace period ending'], ['2027-02-08T03:00:00Z', 'Subscription ended']])('paid reminder %s has exact text and branded HTML', (at, label) => {
  const reminder = dueSubscriptionReminders(schedule, title, new Date(at))[0];
  const html = renderSubscriptionReminderHtml(reminder.subject, reminder.text);
  expect(html).toContain(label);
  expect(html).toContain('Zentara <span lang="ne"');
  expect(html).toContain('शिक्षा');
  expect(html).toContain('max-width:600px');
  expect(html).toContain('If your school has already paid');
  expect(html).toContain('font-weight:700">1 February 2027, 08:45 (Nepal time)</strong>');
  for (const line of reminder.text.split("\n").filter(Boolean)) expect(bodyText(html)).toContain(line);
  expect(html).not.toMatch(/<(img|script|iframe)|https?:|@import|url\(/i);
});
test.each([['2027-01-30T03:00:00Z', 'Trial ending soon'], ['2027-02-01T03:00:00Z', 'Trial ended']])('trial reminder %s preserves fallback', (at, label) => {
  const reminder = dueSubscriptionReminders({...schedule, trialPlan:'PRO', trialStart:start, trialEnd:end}, title, new Date(at)).find(r => r.kind.startsWith('TRIAL_'))!;
  const html = renderSubscriptionReminderHtml(reminder.subject, reminder.text);
  expect(html).toContain(label);
  expect(html).toContain('Standard paid plan');
  for (const line of reminder.text.split("\n").filter(Boolean)) expect(bodyText(html)).toContain(line);
});
test('escapes subject and all school text; never inserts arbitrary markup or dynamic URLs', () => {
  const name = 'A & B <img src=x onerror=alert(1)> "School"';
  const reminder = dueSubscriptionReminders(schedule, name, new Date('2027-01-25T03:00:00Z'))[0];
  const html = renderSubscriptionReminderHtml('<script>alert(1)</script>', reminder.text);
  expect(html).toContain('&amp;');
  expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
  expect(html).toContain('&quot;School&quot;');
  expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
  expect(html).not.toMatch(/<(img|script|iframe)/i);
  expect(bodyText(html)).toContain(name);
  expect(renderSubscriptionReminderHtml('__proto__', 'Hello')).toContain('Subscription notice');
});
