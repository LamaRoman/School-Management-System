import request from "supertest";
import {
  app, authHeader, cleanDatabase, createTestUser, disconnectDatabase, loginAs, fixturePrisma,
} from "../helpers";

const password = "SetupTest@123";
const blank = {
  academicYear: false, classes: false, subjects: false, exams: false,
  teachers: false, assignments: false, students: false,
};

beforeAll(cleanDatabase);
afterAll(async () => {
  await cleanDatabase();
  await disconnectDatabase();
});

it("updates the checklist from a new school through first enrollment, with school and year isolation", async () => {
  const owner = await createTestUser(null, "SUPER_ADMIN", { password });
  const ownerAuth = authHeader((await loginAs(owner.email, password)).token);
  const post = async (authorization: string, path: string, data: object, status = 201) =>
    (await request(app).post(path).set("Authorization", authorization).send(data).expect(status)).body.data;
  const newSchool = async (code: string) => {
    const email = `${code.toLowerCase()}@setup.test`;
    const result = await post(ownerAuth, "/super-admin/schools", {
      name: `Demo School ${code}`, code, adminEmail: email, adminPassword: password,
    });
    const auth = authHeader((await loginAs(email,password)).token);
    // A newly provisioned school is read-only until a paid plan or a trial is granted.
    await request(app).post("/academic-years").set("Authorization", auth).send({ yearBS: "2083", isActive: true }).expect(403);
    await request(app).put(`/super-admin/schools/${result.school.id}/subscription`).set("Authorization",ownerAuth).send({action:"set_plan",plan:"STANDARD",startAt:new Date(Date.now()-1000),endAt:new Date(Date.now()+30*86400000),reason:"Synthetic setup QA"}).expect(200);
    return { id: result.school.id, auth };
  };
  const school = await newSchool("SETUP");
  const other = await newSchool("OTHER");
  const progress = async (authorization = school.auth) =>
    (await request(app).get("/analytics/school-setup").set("Authorization", authorization).expect(200)).body.data;
  const create = (path: string, data: object, status?: number) => post(school.auth, path, data, status);

  expect(await progress()).toEqual(blank);
  expect(await progress(other.auth)).toEqual(blank);
  const year = await create("/academic-years", { yearBS: "2083", isActive: true });
  expect(await progress()).toEqual({ ...blank, academicYear: true });
  const grade = await create("/grades", { name: "Grade I", displayOrder: 1, academicYearId: year.id });
  const sectionId = grade.sections[0].id;
  expect(await progress()).toEqual({ ...blank, academicYear: true, classes: true });
  const subject = await create("/subjects", { name: "English", fullTheoryMarks: 100, gradeId: grade.id });
  await create("/exam-types", { name: "First Terminal", academicYearId: year.id });
  const teacherEmail = "teacher@setup.test";
  await create("/teachers", { name: "First Teacher", email: teacherEmail, password });
  const teacher = await fixturePrisma.teacher.findFirstOrThrow({ where: { schoolId: school.id } });
  const teacherAuth = authHeader((await loginAs(teacherEmail, password)).token);
  await request(app).get("/analytics/school-setup").set("Authorization", teacherAuth).expect(403);

  const academic = { academicYear: true, classes: true, subjects: true, exams: true, teachers: true, assignments: false, students: false };
  expect(await progress()).toEqual(academic);
  await create("/teacher-assignments", { teacherId: teacher.id, sectionId, isClassTeacher: true });
  expect(await progress()).toEqual(academic);
  const assignment = await create("/teacher-assignments", { teacherId: teacher.id, sectionId, subjectId: subject.id });
  expect(await progress()).toEqual({ ...academic, assignments: true });

  const application = await create("/admissions", {
    studentName: "First Student", applyingForGradeId: grade.id, academicYearId: year.id, appliedDate: "2083/01/01",
  });
  expect((await progress()).students).toBe(false);
  await create(`/admissions/${application.id}/approve`, { reviewedDate: "2083/01/01" }, 200);
  await create(`/admissions/${application.id}/enroll`, { sectionId }, 200);
  expect(await progress()).toEqual({ ...academic, assignments: true, students: true });
  expect(await progress(other.auth)).toEqual(blank);

  await fixturePrisma.teacherAssignment.update({
    where: { id: assignment.id }, data: { isTemporary: true, expiresAt: new Date(0) },
  });
  expect((await progress()).assignments).toBe(false);
  await create("/academic-years", { yearBS: "2084", isActive: true });
  expect(await progress()).toEqual({ ...blank, academicYear: true, teachers: true });
});

it("preserves the super-admin school, administrator, and stats response shapes", async () => {
  const owner = await createTestUser(null, "SUPER_ADMIN", { password });
  const auth = authHeader((await loginAs(owner.email, password)).token);
  const get = (path: string) => request(app).get(path).set("Authorization", auth);
  const post = (path: string, data: object) => request(app).post(path).set("Authorization", auth).send(data);
  const statsBefore = (await get("/super-admin/stats").expect(200)).body.data;

  const { body: { data: created } } = await post("/super-admin/schools", {
    name: "School contract", code: "SCON", adminEmail: "first@school-contract.test",
    adminPassword: password, websiteRevalidateSecret: "test-only-value",
  }).expect(201);
  expect(created.admin).toEqual({ id: expect.any(String), email: "first@school-contract.test", role: "ADMIN" });
  expect(created.school).not.toHaveProperty("websiteRevalidateSecret");

  const path = "/super-admin/schools/" + created.school.id;
  const { body: { data: admin } } = await post(path + "/admins", {
    email: "second@school-contract.test", password,
  }).expect(201);
  expect(admin).toEqual({ id: expect.any(String), email: "second@school-contract.test", role: "ADMIN" });
  const admins = (await get(path + "/admins").expect(200)).body.data;
  expect(admins.map(row => row.id)).toEqual([created.admin.id, admin.id]);
  expect(admins[1]).toEqual({ ...admin, isActive: true, createdAt: expect.any(String) });

  const detail = (await get(path).expect(200)).body.data;
  expect(detail._count).toEqual({ users: 2, academicYears: 0, teachers: 0 });
  expect(detail).not.toHaveProperty("websiteRevalidateSecret");
  const listing = (await get("/super-admin/schools").expect(200)).body.data;
  expect(listing.find(row => row.id === detail.id)).toEqual({ ...detail, studentCount: 0 });
  const statsAfter = (await get("/super-admin/stats").expect(200)).body.data;
  expect(statsAfter).toEqual({
    totalSchools: statsBefore.totalSchools + 1,
    activeSchools: statsBefore.activeSchools + 1,
    totalUsers: statsBefore.totalUsers + 2,
    totalStudents: statsBefore.totalStudents,
  });
});

it("provisions school admins manually and restricts password reset to the scoped super admin action", async () => {
  const owner = await createTestUser(null, "SUPER_ADMIN", { password });
  const superAuth = authHeader((await loginAs(owner.email, password)).token);
  const email = "manual-admin@setup.test";
  const create = (data: object) => request(app).post("/super-admin/schools").set("Authorization", superAuth).send(data);
  await create({ name: "Manual School", code: "MAN", adminEmail: email }).expect(400);
  const created = (await create({
    name: "Manual School", code: "MAN", adminEmail: email, adminPassword: password,
  }).expect(201)).body.data;
  expect(created).not.toHaveProperty("invitation");
  const login = await loginAs(email, password);
  const adminAuth = authHeader(login.token);
  const resetPath = `/super-admin/schools/${created.school.id}/admins/${created.admin.id}/reset-password`;
  const newPassword = "ManualReset@123";
  await request(app).put(resetPath).set("Authorization", adminAuth).send({ password: newPassword }).expect(403);
  await request(app).put(`/super-admin/schools/bad-school/admins/${created.admin.id}/reset-password`)
    .set("Authorization", superAuth).send({ password: newPassword }).expect(404);
  const teacher = await createTestUser(created.school.id, "TEACHER");
  await request(app).put(`/super-admin/schools/${created.school.id}/admins/${teacher.id}/reset-password`)
    .set("Authorization", superAuth).send({ password: newPassword }).expect(404);

  await request(app).put(resetPath).set("Authorization", superAuth).send({ password: newPassword }).expect(200);
  await request(app).get("/auth/me").set("Authorization", adminAuth).expect(401);
  await request(app).post("/auth/refresh").send({ refreshToken: login.refreshToken }).expect(401);
  await request(app).post("/auth/login").send({ email, password }).expect(401);
  const freshAdmin = authHeader((await loginAs(email, newPassword)).token);
  await request(app).put(`/super-admin/schools/${created.school.id}/subscription`).set("Authorization",superAuth).send({action:"set_plan",plan:"BASIC",startAt:new Date(Date.now()-1000),endAt:new Date(Date.now()+30*86400000),reason:"Synthetic setup QA"}).expect(200);
  await request(app).put("/school").set("Authorization", freshAdmin).send({
    name: "Manual School", nameNp: "विद्यालय", address: "Kathmandu",
  }).expect(200);
  await fixturePrisma.user.update({
    where: { id: created.admin.id }, data: { isActive: false, needsManualPasswordSetup: true },
  });
  await request(app).put(resetPath).set("Authorization", superAuth).send({ password }).expect(200);
  await loginAs(email, password);
  expect(await fixturePrisma.user.findUnique({ where: { id: created.admin.id } })).toMatchObject({
    isActive: true, needsManualPasswordSetup: false,
  });
});

it("only lets Super Admin rename a registered school while preserving school profile edits", async () => {
  const owner = await createTestUser(null, "SUPER_ADMIN", { password });
  const ownerAuth = authHeader((await loginAs(owner.email, password)).token);
  const email = "name-lock@setup.test";
  const school = (await request(app).post("/super-admin/schools").set("Authorization", ownerAuth)
    .send({ name: "Registered School", code: "LOCK", adminEmail: email, adminPassword: password })
    .expect(201)).body.data.school;
  const adminAuth = authHeader((await loginAs(email, password)).token);
  await request(app).put(`/super-admin/schools/${school.id}/subscription`).set("Authorization", ownerAuth)
    .send({ action: "set_plan", plan: "BASIC", startAt: new Date(Date.now()-1000), endAt: new Date(Date.now()+30*86400000), reason: "Synthetic lock QA" }).expect(200);
  const update = (data: object) => request(app).put("/school").set("Authorization", adminAuth).send(data);
  const profile = async () => (await request(app).get("/school").set("Authorization", adminAuth).expect(200)).body.data;
  await update({ address: "Kathmandu", nameNp: "विद्यालय", motto: "Learn" }).expect(200);
  await update({ name: "Registered School", phone: "012345678" }).expect(200);
  await update({ name: "Unauthorized Rename", address: "Must not be applied" }).expect(400);
  expect(await profile()).toMatchObject({ name: "Registered School", address: "Kathmandu", nameNp: "विद्यालय", phone: "012345678", motto: "Learn" });
  await request(app).put(`/super-admin/schools/${school.id}`).set("Authorization", adminAuth).send({ name: "Bypass" }).expect(403);
  const teacher = await createTestUser(school.id, "TEACHER", { password });
  const teacherAuth = authHeader((await loginAs(teacher.email, password)).token);
  await request(app).put("/school").set("Authorization", teacherAuth).send({ name: "Teacher Bypass" }).expect(403);
  await request(app).put(`/super-admin/schools/${school.id}`).set("Authorization", ownerAuth).send({ name: "Official Rename" }).expect(200);
  await update({ name: "Registered School", motto: "Stale" }).expect(400);
  await update({ motto: "Keep learning" }).expect(200);
  expect(await profile()).toMatchObject({ name: "Official Rename", address: "Kathmandu", motto: "Keep learning" });
});
