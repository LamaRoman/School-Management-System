import request from "supertest";
import { setTimeout as delay } from "node:timers/promises";
import { app, authHeader, cleanDatabase, createTestUser, disconnectDatabase, fixturePrisma, loginAs, seedSchoolContext } from "../helpers";
import * as delivery from "../../modules/auth/staffEmailDelivery";
import * as actions from "../../modules/auth/staffEmailActions";

const requestedReset = jest.spyOn(actions, "requestStaffPasswordReset");

const sent = jest.spyOn(delivery, "sendStaffAccountEmail").mockResolvedValue();
jest.spyOn(delivery, "staffEmailDeliveryConfigured").mockReturnValue(true);

const password = "Test@123";
const newPassword = "StaffNew@123";
const lifetime = 10 * 60 * 1000;
const setupLifetime = 48 * 60 * 60 * 1000;
const verify = (token: string) => request(app).post("/auth/staff/activation").send({ token });
const reset = (token: string) => request(app).post("/auth/staff/reset-password").send({ token, password: newPassword });
const requestReset = (email: string) => request(app).post("/auth/staff/forgot-password").send({ email }).expect(202);
const completeSetup = (token: string) => request(app).post("/auth/staff/setup").send({ token, password: newPassword });

function linkFor(email: string, pathname: string) {
  const mail = sent.mock.calls.filter(([to, , text]) => to === email && text.includes(pathname + "#")).at(-1);
  if (!mail) throw new Error("Expected an email link");
  const url = new URL(mail[2].split("\n").find(line => line.startsWith("http"))!);
  expect(url.pathname).toBe(pathname);
  expect(url.search).toBe("");
  expect(mail[3]).toContain(`href="${url.href}"`);
  expect(mail[3]).toContain("Zentara शिक्षा".split(" ")[0]);
  expect(mail[3]).toContain("शिक्षा");
  expect(mail[3]).toContain(pathname === "/set-up-staff-account" ? "48 hours" : "10 minutes");
  return new URLSearchParams(url.hash.slice(1)).get("token")!;
}

async function waitForResetEmail(email: string) {
  for (let attempt = 0; attempt < 50; attempt++) {
    if (sent.mock.calls.some(([to, , text]) => to === email && text.includes("/reset-password#"))) return;
    await delay(20);
  }
  throw new Error("Password reset email was not sent");
}

beforeAll(cleanDatabase);
beforeEach(() => { sent.mockClear(); requestedReset.mockClear(); });
afterAll(async () => {
  jest.restoreAllMocks();
  await cleanDatabase();
  await disconnectDatabase();
});

it("lets new teachers and accountants set their passwords and verify email with single-use 48-hour links", async () => {
  const { admin } = await seedSchoolContext({ schoolCode: "SETUP" });
  const { admin: anotherAdmin } = await seedSchoolContext({ schoolCode: "OTHER" });
  const auth = authHeader((await loginAs(admin.email)).token);
  const otherAuth = authHeader((await loginAs(anotherAdmin.email)).token);
  const email = "teacher-setup@staff.test";
  const accountantEmail = "accountant-setup@staff.test";
  const before = Date.now();
  const teacher = (await request(app).post("/teachers").set("Authorization", auth)
    .send({ name: "Setup Teacher", email }).expect(201)).body.data;
  const accountant = (await request(app).post("/staff").set("Authorization", auth)
    .send({ email: accountantEmail }).expect(201)).body.data;
  expect(teacher).toMatchObject({ setupEmailSent: true, user: { staffPasswordSetupPending: true } });
  expect(accountant).toMatchObject({ setupEmailSent: true, staffPasswordSetupPending: true });
  const setupPath = "/set-up-staff-account";
  const firstLink = linkFor(email, setupPath);
  const accountantLink = linkFor(accountantEmail, setupPath);
  expect(sent.mock.calls.every(([, , text]) => text.includes("48 hours"))).toBe(true);
  const teacherAction = { userId_kind: { userId: teacher.user.id, kind: "SET_PASSWORD" as const } };
  const issued = await fixturePrisma.staffEmailAction.findUniqueOrThrow({ where: teacherAction });
  expect(issued.tokenHash).not.toBe(firstLink);
  expect(issued.expiresAt.getTime()).toBeGreaterThanOrEqual(before + setupLifetime);
  expect(issued.expiresAt.getTime()).toBeLessThanOrEqual(Date.now() + setupLifetime);

  const login = (email: string) => request(app).post("/auth/login").send({ email, password: newPassword });
  await login(email).expect(401);
  await verify(firstLink).expect(400);
  await reset(firstLink).expect(400);
  await request(app).post(`/teachers/${teacher.id}/reset-password`).set("Authorization", auth)
    .send({ newPassword }).expect(404);
  const resendTeacher = (authorization: string) => request(app).post(`/teachers/${teacher.id}/setup-email`)
    .set("Authorization", authorization).send({});
  await resendTeacher(otherAuth).expect(404);
  await request(app).post(`/staff/${accountant.id}/setup-email`).set("Authorization", otherAuth).expect(404);

  await fixturePrisma.staffEmailAction.update({ where: teacherAction, data: { expiresAt: new Date(0) } });
  await completeSetup(firstLink).expect(400);
  await resendTeacher(auth).expect(200);
  const replacement = linkFor(email, setupPath);
  expect(replacement).not.toBe(firstLink);
  await completeSetup(firstLink).expect(400);
  const attempts = await Promise.all([completeSetup(replacement), completeSetup(replacement)]);
  expect(attempts.map(attempt => attempt.status).sort()).toEqual([200, 400]);
  const teacherSession = await login(email).expect(200);
  expect(teacherSession.body.data.user.emailVerified).toBe(true);
  await request(app).get("/school").set("Authorization", authHeader(teacherSession.body.data.token)).expect(200);
  await resendTeacher(auth).expect(404);

  const accountantAction = { userId_kind: { userId: accountant.id, kind: "SET_PASSWORD" as const } };
  // Replace a link that would otherwise still be valid to test invalidation.
  await fixturePrisma.staffEmailAction.update({
    where: accountantAction, data: { expiresAt: new Date(Date.now() + setupLifetime - 120_000) },
  });
  await request(app).post(`/staff/${accountant.id}/setup-email`).set("Authorization", auth).expect(200);
  await completeSetup(accountantLink).expect(400);
  await completeSetup(linkFor(accountantEmail, setupPath)).expect(200);
  const accountantSession = await login(accountantEmail).expect(200);
  expect(accountantSession.body.data.user.emailVerified).toBe(true);
  expect(await fixturePrisma.user.findUnique({ where: { id: accountant.id } })).toMatchObject({
    staffPasswordSetupPending: false, emailVerifiedAt: expect.any(Date),
  });
});

it("sends activation when staff accounts are created and unlocks only after a current link is used", async () => {
  const { admin } = await seedSchoolContext({ schoolCode: "VERIFY" });
  const ownerAuth = authHeader((await loginAs(admin.email)).token);
  const email = "activate-teacher@staff.test";
  const firstSentAt = Date.now();
  const teacher = (await request(app).post("/teachers").set("Authorization", ownerAuth)
    .send({ email, name: "Activation Teacher", password }).expect(201)).body.data;
  const accountant = "activate-accountant@staff.test";
  await request(app).post("/staff").set("Authorization", ownerAuth).send({ email: accountant, role: "ACCOUNTANT", password }).expect(201);
  expect(linkFor(accountant, "/activate-staff-email")).toMatch(/^[\w-]{43}$/);

  const stale = linkFor(email, "/activate-staff-email");
  const key = { userId_kind: { userId: teacher.user.id, kind: "VERIFY_EMAIL" as const } };
  const initial = await fixturePrisma.staffEmailAction.findUniqueOrThrow({ where: key });
  expect(initial.tokenHash).not.toBe(stale);
  expect(initial.expiresAt.getTime()).toBeGreaterThanOrEqual(firstSentAt + lifetime);
  expect(initial.expiresAt.getTime()).toBeLessThanOrEqual(Date.now() + lifetime);
  const login = await loginAs(email);
  const auth = authHeader(login.token);
  await request(app).get("/auth/me").set("Authorization", auth).expect(200).expect(res => {
    expect(res.body.data.emailVerified).toBe(false);
  });
  await request(app).get("/school").set("Authorization", auth).expect(403);
  await request(app).post("/auth/staff/activation/resend").set("Authorization", ownerAuth).expect(403);
  const resend = () => request(app).post("/auth/staff/activation/resend").set("Authorization", auth);
  await resend().expect(400);
  await fixturePrisma.staffEmailAction.update({ where: key, data: { expiresAt: new Date(Date.now() + 8 * 60_000) } });
  await resend().expect(200);
  const fresh = linkFor(email, "/activate-staff-email");
  expect(fresh).not.toBe(stale);
  await verify(stale).expect(400);
  await reset(fresh).expect(400);
  const results = await Promise.all([verify(fresh), verify(fresh)]);
  expect(results.map(result => result.status).sort()).toEqual([200, 400]);
  await request(app).get("/school").set("Authorization", auth).expect(200);
  await request(app).get("/auth/me").set("Authorization", auth).expect(200).expect(res => {
    expect(res.body.data.emailVerified).toBe(true);
  });

  const changedEmail = "changed-teacher@staff.test";
  await request(app).put(`/teachers/${teacher.id}`).set("Authorization", ownerAuth).send({ email: changedEmail }).expect(200);
  await request(app).get("/school").set("Authorization", auth).expect(401);
  const changedAuth = authHeader((await loginAs(changedEmail)).token);
  await request(app).get("/school").set("Authorization", changedAuth).expect(403);
  const changedToken = linkFor(changedEmail, "/activate-staff-email");
  await fixturePrisma.staffEmailAction.update({ where: key, data: { expiresAt: new Date(0) } });
  await verify(changedToken).expect(400);
  await request(app).post("/auth/staff/activation/resend").set("Authorization", changedAuth).expect(200);
  await verify(linkFor(changedEmail, "/activate-staff-email")).expect(200);
  await request(app).get("/school").set("Authorization", changedAuth).expect(200);
});

it("keeps the account locked and allows retry after a delivery failure", async () => {
  const { admin } = await seedSchoolContext({ schoolCode: "EMAIL" });
  const adminAuth = authHeader((await loginAs(admin.email)).token);
  const email = "retry-activation@staff.test";
  sent.mockRejectedValueOnce(new Error("Simulated provider failure"));
  const created = (await request(app).post("/staff").set("Authorization", adminAuth).send({ email, password }).expect(201)).body.data;
  expect(await fixturePrisma.staffEmailAction.count({ where: { userId: created.id } })).toBe(0);
  const staffAuth = authHeader((await loginAs(email)).token);
  await request(app).get("/school").set("Authorization", staffAuth).expect(403);
  await request(app).post("/auth/staff/activation/resend").set("Authorization", staffAuth).expect(200);
  await verify(linkFor(email, "/activate-staff-email")).expect(200);
  await request(app).get("/school").set("Authorization", staffAuth).expect(200);
});

it("only emails verified staff and revokes existing sessions after a one-time password reset", async () => {
  const { school, admin } = await seedSchoolContext({ schoolCode: "RECOV" });
  const accountant = await createTestUser(school.id, "ACCOUNTANT");
  const unverified = await createTestUser(school.id, "TEACHER", { emailVerifiedAt: null });
  const inactive = await createTestUser(school.id, "ACCOUNTANT", { isActive: false });
  const oldSession = await loginAs(accountant.email);
  const before = Date.now();
  const submitted = await Promise.all([
    requestReset(admin.email), requestReset(unverified.email), requestReset(inactive.email),
    requestReset("missing@staff.test"), requestReset(accountant.email), requestReset(accountant.email),
  ]);
  expect(submitted.every(result => result.body.data.message === submitted[0].body.data.message)).toBe(true);
  // The HTTP endpoint deliberately returns before delivery. Drain all requests
  // before expiring a token or a delayed duplicate could observe the expired test row.
  expect(requestedReset).toHaveBeenCalledTimes(6);
  await Promise.all(requestedReset.mock.results.map(result => result.value));
  await waitForResetEmail(accountant.email);
  expect(sent.mock.calls.map(([to]) => to)).toEqual([accountant.email]);
  const key = { userId_kind: { userId: accountant.id, kind: "RESET_PASSWORD" as const } };
  const issued = await fixturePrisma.staffEmailAction.findUniqueOrThrow({ where: key });
  expect(issued.expiresAt.getTime()).toBeGreaterThanOrEqual(before + lifetime);
  expect(issued.expiresAt.getTime()).toBeLessThanOrEqual(Date.now() + lifetime);
  const expired = linkFor(accountant.email, "/reset-password");
  await fixturePrisma.staffEmailAction.update({ where: key, data: { expiresAt: new Date(0) } });
  await reset(expired).expect(400);
  sent.mockClear();
  await requestReset(accountant.email);
  await requestedReset.mock.results.at(-1)!.value;
  await waitForResetEmail(accountant.email);
  const token = linkFor(accountant.email, "/reset-password");
  await verify(token).expect(400);
  await reset(token).expect(200);
  await reset(token).expect(400);
  await request(app).get("/auth/me").set("Authorization", authHeader(oldSession.token)).expect(401);
  await request(app).post("/auth/refresh").send({ refreshToken: oldSession.refreshToken }).expect(401);
  await request(app).post("/auth/login").send({ email: accountant.email, password }).expect(401);
  await loginAs(accountant.email, newPassword);
});
