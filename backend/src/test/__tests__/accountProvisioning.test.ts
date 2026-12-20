/** Account lifecycle and student registration integration tests. */

import request from "supertest";
import {
  app,
  fixturePrisma,
  cleanDatabase,
  disconnectDatabase,
  seedSchoolContext,
  loginAs,
  authHeader,
} from "../helpers";

let ctx: Awaited<ReturnType<typeof seedSchoolContext>>;
let adminToken: string;

beforeAll(async () => {
  await cleanDatabase();
  ctx = await seedSchoolContext({
    schoolName: "Provisioning Test School",
    schoolCode: "PTS",
    adminEmail: "admin@provisioning.test",
  });
  const login = await loginAs("admin@provisioning.test", ctx.adminPassword);
  adminToken = login.token;
});

afterAll(async () => {
  await disconnectDatabase();
});

// ─── #2: deactivation must not corrupt the login email ──

describe("Teacher deactivate/reactivate cycles", () => {
  const email = "cycle.teacher@provisioning.test";
  const password = "Teach@123";
  let teacherId: string;

  beforeAll(async () => {
    const res = await request(app)
      .post("/teachers")
      .set("Authorization", authHeader(adminToken))
      .send({ name: "Cycle Teacher", email, password });
    expect(res.status).toBe(201);
    teacherId = res.body.data.id;
  });

  it("creates the teacher with a working login", async () => {
    const login = await request(app).post("/auth/login").send({ email, password });
    expect(login.status).toBe(200);
  });

  it("survives a repeated deactivation without stacking the email marker", async () => {
    // Two DELETEs — a double-clicked confirm, or any client retry.
    await request(app).delete(`/teachers/${teacherId}`).set("Authorization", authHeader(adminToken));
    await request(app).delete(`/teachers/${teacherId}`).set("Authorization", authHeader(adminToken));

    const user = await fixturePrisma.user.findFirstOrThrow({ where: { teacherId } });
    expect(user.isActive).toBe(false);
    expect(user.email).toBe(`deleted_${user.id}_${email}`);
    // The bug: `deleted_<id>_deleted_<id>_<email>`
    expect(user.email.match(/deleted_/g)).toHaveLength(1);
  });

  it("restores a login that actually works after reactivation", async () => {
    const res = await request(app)
      .put(`/teachers/${teacherId}`)
      .set("Authorization", authHeader(adminToken))
      .send({ isActive: true });
    expect(res.status).toBe(200);

    const user = await fixturePrisma.user.findFirstOrThrow({ where: { teacherId } });
    expect(user.email).toBe(email);
    expect(user.isActive).toBe(true);

    const login = await request(app).post("/auth/login").send({ email, password });
    expect(login.status).toBe(200);
  });

  it("repairs an email already stacked by the old code", async () => {
    const user = await fixturePrisma.user.findFirstOrThrow({ where: { teacherId } });
    // Reproduce the corruption the previous implementation left behind.
    await fixturePrisma.user.update({
      where: { id: user.id },
      data: { isActive: false, email: `deleted_${user.id}_deleted_${user.id}_${email}` },
    });
    await fixturePrisma.teacher.update({ where: { id: teacherId }, data: { isActive: false } });

    await request(app)
      .put(`/teachers/${teacherId}`)
      .set("Authorization", authHeader(adminToken))
      .send({ isActive: true });

    const repaired = await fixturePrisma.user.findFirstOrThrow({ where: { teacherId } });
    expect(repaired.email).toBe(email);

    const login = await request(app).post("/auth/login").send({ email, password });
    expect(login.status).toBe(200);
  });
});

// ─── Orphaned teachers must not report false success ────

describe("Teacher with no linked login account", () => {
  let orphanId: string;

  beforeAll(async () => {
    // Mirrors a teacher created before login accounts were linked.
    const orphan = await fixturePrisma.teacher.create({
      data: { schoolId: ctx.school.id, name: "Orphan Teacher", email: "orphan@provisioning.test" },
    });
    orphanId = orphan.id;
  });

  it("still allows editing details that do not need an account", async () => {
    const res = await request(app)
      .put(`/teachers/${orphanId}`)
      .set("Authorization", authHeader(adminToken))
      // The edit form always resends the prefilled address unchanged.
      .send({ name: "Orphan Renamed", phone: "9800000000", email: "orphan@provisioning.test" });
    expect(res.status).toBe(200);
    expect(res.body.data.name).toBe("Orphan Renamed");
  });

  it("rejects changing the login email instead of silently succeeding", async () => {
    const res = await request(app)
      .put(`/teachers/${orphanId}`)
      .set("Authorization", authHeader(adminToken))
      .send({ email: "newaddress@provisioning.test" });
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/no login account/i);

    const after = await fixturePrisma.teacher.findUniqueOrThrow({ where: { id: orphanId } });
    expect(after.email).toBe("orphan@provisioning.test");
  });

  it("rejects reactivation instead of implying access was restored", async () => {
    await fixturePrisma.teacher.update({ where: { id: orphanId }, data: { isActive: false } });

    const res = await request(app)
      .put(`/teachers/${orphanId}`)
      .set("Authorization", authHeader(adminToken))
      .send({ isActive: true });
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/no login account/i);
  });

  it("still allows deactivating — there is simply no account to disable", async () => {
    await fixturePrisma.teacher.update({ where: { id: orphanId }, data: { isActive: true } });

    const res = await request(app)
      .put(`/teachers/${orphanId}`)
      .set("Authorization", authHeader(adminToken))
      .send({ isActive: false });
    expect(res.status).toBe(200);
    expect(res.body.data.isActive).toBe(false);
  });
});

// ─── One address, one active teacher ────────────────────

describe("Duplicate teacher email guard", () => {
  const email = "shared.address@provisioning.test";

  it("blocks a second active teacher on an address held without a login", async () => {
    // An accountless record still occupies the address as far as staff are
    // concerned, and `teachers.email` has no unique index to catch it.
    await fixturePrisma.teacher.create({
      data: { schoolId: ctx.school.id, name: "Holder", email, isActive: true },
    });

    const res = await request(app)
      .post("/teachers")
      .set("Authorization", authHeader(adminToken))
      .send({ name: "Second Teacher", email, password: "Second@123" });
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/Holder is already using/i);

    expect(await fixturePrisma.teacher.count({ where: { email, isActive: true } })).toBe(1);
  });

  it("blocks reassigning that address to another teacher via edit", async () => {
    const other = await request(app)
      .post("/teachers")
      .set("Authorization", authHeader(adminToken))
      .send({ name: "Edit Target", email: "edit.target@provisioning.test", password: "Edit@1234" });

    const res = await request(app)
      .put(`/teachers/${other.body.data.id}`)
      .set("Authorization", authHeader(adminToken))
      .send({ email });
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/already using/i);
  });

  it("still lets a deactivated teacher's address be reused", async () => {
    const freed = "freed.address@provisioning.test";
    const created = await request(app)
      .post("/teachers")
      .set("Authorization", authHeader(adminToken))
      .send({ name: "Leaver", email: freed, password: "Leaver@123" });

    await request(app)
      .delete(`/teachers/${created.body.data.id}`)
      .set("Authorization", authHeader(adminToken));

    const res = await request(app)
      .post("/teachers")
      .set("Authorization", authHeader(adminToken))
      .send({ name: "Replacement", email: freed, password: "Replace@123" });
    expect(res.status).toBe(201);

    const login = await request(app).post("/auth/login").send({ email: freed, password: "Replace@123" });
    expect(login.status).toBe(200);
  });
});

// ─── Deactivation moves both rows or neither ────────────

describe("Deactivation is atomic", () => {
  it("leaves teacher and login consistent", async () => {
    const email = "atomic.deactivate@provisioning.test";
    const created = await request(app)
      .post("/teachers")
      .set("Authorization", authHeader(adminToken))
      .send({ name: "Atomic Deactivate", email, password: "Atomic@123" });

    await request(app)
      .delete(`/teachers/${created.body.data.id}`)
      .set("Authorization", authHeader(adminToken));

    const teacher = await fixturePrisma.teacher.findUniqueOrThrow({ where: { id: created.body.data.id } });
    const user = await fixturePrisma.user.findFirstOrThrow({ where: { teacherId: created.body.data.id } });
    expect(teacher.isActive).toBe(false);
    expect(user.isActive).toBe(false);

    // The whole point: a deactivated teacher must not still be able to sign in.
    const login = await request(app).post("/auth/login").send({ email, password: "Atomic@123" });
    expect(login.status).toBe(401);
  });

  it("deactivates a student record without creating a login", async () => {
    const created = await request(app)
      .post("/students")
      .set("Authorization", authHeader(adminToken))
      .send({ name: "Atomic Student Deactivate", sectionId: ctx.section.id });

    await request(app)
      .delete(`/students/${created.body.data.id}`)
      .set("Authorization", authHeader(adminToken));

    const student = await fixturePrisma.student.findUniqueOrThrow({ where: { id: created.body.data.id } });
    expect(student.isActive).toBe(false);
    expect(await fixturePrisma.user.count({ where: { studentId: created.body.data.id } })).toBe(0);
  });
});

// ─── Lockout must not become an existence oracle ────────

describe("Failed logins do not reveal whether an account exists", () => {
  it("locks an unknown email exactly like a real one", async () => {
    const unknown = "definitely.not.a.user@provisioning.test";
    const real = "oracle.check@provisioning.test";
    await request(app)
      .post("/teachers")
      .set("Authorization", authHeader(adminToken))
      .send({ name: "Oracle Check", email: real, password: "Oracle@123" });

    const hammer = async (email: string) => {
      const codes: number[] = [];
      for (let i = 0; i < 6; i++) {
        const res = await request(app).post("/auth/login").send({ email, password: "wrong-password" });
        codes.push(res.status);
      }
      return codes;
    };

    // Identical status sequences, so "locked" cannot be used to tell a real
    // account from a made-up one.
    expect(await hammer(unknown)).toEqual(await hammer(real));
  });
});

// ─── Repairing a teacher that has no login account ──────

describe("Reset password provisions a missing account", () => {
  it("creates a working login from the teacher's own email", async () => {
    const orphan = await fixturePrisma.teacher.create({
      data: { schoolId: ctx.school.id, name: "Repair Me", email: "repair.me@provisioning.test" },
    });

    const res = await request(app)
      .post(`/teachers/${orphan.id}/reset-password`)
      .set("Authorization", authHeader(adminToken))
      .send({ newPassword: "Repaired@1" });
    expect(res.status).toBe(200);
    expect(res.body.data.message).toMatch(/created/i);

    const login = await request(app)
      .post("/auth/login")
      .send({ email: "repair.me@provisioning.test", password: "Repaired@1" });
    expect(login.status).toBe(200);
    expect(login.body.data.user.role).toBe("TEACHER");

    // And the record is no longer an orphan, so editing it works again.
    const edit = await request(app)
      .put(`/teachers/${orphan.id}`)
      .set("Authorization", authHeader(adminToken))
      .send({ email: "repaired.new@provisioning.test" });
    expect(edit.status).toBe(200);
  });

  it("accepts an explicit email when the record has none", async () => {
    const orphan = await fixturePrisma.teacher.create({
      data: { schoolId: ctx.school.id, name: "No Email Teacher" },
    });

    const missing = await request(app)
      .post(`/teachers/${orphan.id}/reset-password`)
      .set("Authorization", authHeader(adminToken))
      .send({ newPassword: "Repaired@2" });
    expect(missing.status).toBe(400);
    expect(missing.body.error).toMatch(/provide an email/i);

    const res = await request(app)
      .post(`/teachers/${orphan.id}/reset-password`)
      .set("Authorization", authHeader(adminToken))
      .send({ newPassword: "Repaired@2", email: "supplied@provisioning.test" });
    expect(res.status).toBe(200);

    // The teacher's own email column is brought in step with the login address.
    const after = await fixturePrisma.teacher.findUniqueOrThrow({ where: { id: orphan.id } });
    expect(after.email).toBe("supplied@provisioning.test");

    const login = await request(app)
      .post("/auth/login")
      .send({ email: "supplied@provisioning.test", password: "Repaired@2" });
    expect(login.status).toBe(200);
  });

  it("refuses an email already used by another account", async () => {
    const orphan = await fixturePrisma.teacher.create({
      data: { schoolId: ctx.school.id, name: "Clash Teacher", email: "admin@provisioning.test" },
    });

    const res = await request(app)
      .post(`/teachers/${orphan.id}/reset-password`)
      .set("Authorization", authHeader(adminToken))
      .send({ newPassword: "Repaired@3" });
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/already used/i);

    expect(await fixturePrisma.user.count({ where: { teacherId: orphan.id } })).toBe(0);
  });

  it("does not hand a deactivated teacher a working login", async () => {
    const orphan = await fixturePrisma.teacher.create({
      data: {
        schoolId: ctx.school.id,
        name: "Inactive Teacher",
        email: "inactive@provisioning.test",
        isActive: false,
      },
    });

    const res = await request(app)
      .post(`/teachers/${orphan.id}/reset-password`)
      .set("Authorization", authHeader(adminToken))
      .send({ newPassword: "Repaired@4" });
    expect(res.status).toBe(200);
    expect(res.body.data.message).toMatch(/reactivate/i);

    const created = await fixturePrisma.user.findFirstOrThrow({ where: { teacherId: orphan.id } });
    expect(created.isActive).toBe(false);

    const blocked = await request(app)
      .post("/auth/login")
      .send({ email: "inactive@provisioning.test", password: "Repaired@4" });
    expect(blocked.status).toBe(401);

    // Reactivating the record — now permitted, since the account exists — enables it.
    await request(app)
      .put(`/teachers/${orphan.id}`)
      .set("Authorization", authHeader(adminToken))
      .send({ isActive: true });

    const login = await request(app)
      .post("/auth/login")
      .send({ email: "inactive@provisioning.test", password: "Repaired@4" });
    expect(login.status).toBe(200);
  });

  it("still just resets the password when an account already exists", async () => {
    const email = "existing.reset@provisioning.test";
    const created = await request(app)
      .post("/teachers")
      .set("Authorization", authHeader(adminToken))
      .send({ name: "Existing Account", email, password: "Before@123" });

    const res = await request(app)
      .post(`/teachers/${created.body.data.id}/reset-password`)
      .set("Authorization", authHeader(adminToken))
      .send({ newPassword: "After@123" });
    expect(res.status).toBe(200);
    expect(res.body.data.message).toMatch(/password reset/i);

    expect((await request(app).post("/auth/login").send({ email, password: "After@123" })).status).toBe(200);
    expect(await fixturePrisma.user.count({ where: { teacherId: created.body.data.id } })).toBe(1);
  });
});

describe("Student registration without sign-in accounts", () => {
  const auth = () => authHeader(adminToken);

  it("allows staff to deactivate and restore a student record without creating or restoring a login", async () => {
    const response = await request(app).post("/students").set("Authorization", auth())
      .send({ name: "Cycle Student", sectionId: ctx.section.id }).expect(201);
    const studentId = response.body.data.id;
    const user = await fixturePrisma.user.create({
      data: { role: "STUDENT", email: "retired.student@provisioning.test", password: "unused", isActive: false,
        studentId, schoolId: ctx.school.id },
    });
    await request(app).delete(`/students/${studentId}`).set("Authorization", auth()).expect(200);
    const restored = await request(app).put(`/students/${studentId}`).set("Authorization", auth())
      .send({ isActive: true }).expect(200);
    expect(restored.body.data.isActive).toBe(true);
    expect(await fixturePrisma.user.findUnique({ where: { id: user.id } })).toMatchObject({
      email: user.email, isActive: false,
    });
  });

  it("imports student records without creating users", async () => {
    const response = await request(app).post("/students/bulk").set("Authorization", auth())
      .send({ sectionId: ctx.section.id, students: [{ name: "Bulk One" }, { name: "Bulk Two" }] }).expect(201);
    expect(response.body.data).toHaveLength(2);
    expect(await fixturePrisma.user.count({ where: { studentId: { in: response.body.data.map(student => student.id) } } })).toBe(0);
  });

  it("rolls back the full batch when two imported students have the same roll number", async () => {
    await request(app).post("/students/bulk").set("Authorization", auth())
      .send({ sectionId: ctx.section.id, students: [
        { name: "First Atomic Import", rollNo: 45 }, { name: "Second Atomic Import", rollNo: 45 },
      ] }).expect(409);
    expect(await fixturePrisma.student.count({ where: { sectionId: ctx.section.id, rollNo: 45 } })).toBe(0);
  });
});

it("preserves the teacher roster, all-teachers list, and school-scoped detail contract", async () => {
  const auth = authHeader(adminToken);
  const email = "roster.teacher@provisioning.test";
  const created = await request(app).post("/teachers").set("Authorization", auth)
    .send({ name: "Roster Teacher", email, password: "Teach@123" }).expect(201);
  const teacher = created.body.data;
  const linkedUser = { id: expect.any(String), email, isActive: true };
  const foreignSchool = await fixturePrisma.school.create({ data: { name: "Other Teacher School", code: "OTR" } });
  const foreignTeacher = await fixturePrisma.teacher.create({ data: { schoolId: foreignSchool.id, name: "Other Teacher" } });

  const active = await request(app).get("/teachers").set("Authorization", auth).expect(200);
  expect(active.body.data).toContainEqual(expect.objectContaining({ id: teacher.id, assignments: [], user: linkedUser }));

  const detail = await request(app).get("/teachers/" + teacher.id).set("Authorization", auth).expect(200);
  expect(detail.body.data).toEqual(teacher);
  expect(detail.body.data.user).toEqual(linkedUser);
  await request(app).get("/teachers/" + foreignTeacher.id).set("Authorization", auth)
    .expect(404, { error: "Record not found." });

  await request(app).delete("/teachers/" + teacher.id).set("Authorization", auth).expect(200);
  const activeAfter = await request(app).get("/teachers").set("Authorization", auth).expect(200);
  expect(activeAfter.body.data.map(row => row.id)).not.toContain(teacher.id);
  const all = await request(app).get("/teachers/all").set("Authorization", auth).expect(200);
  expect(all.body.data).toContainEqual(expect.objectContaining({
    id: teacher.id, isActive: false, user: expect.objectContaining({ isActive: false }),
  }));
  expect(all.body.data.map(row => row.id)).not.toContain(foreignTeacher.id);
});
