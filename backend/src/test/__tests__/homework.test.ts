import request from "supertest";
import {
  app, authHeader, cleanDatabase, createTestTeacher, createTestUser, disconnectDatabase, loginAs, fixturePrisma,
  seedSchoolContext,
} from "../helpers";

beforeAll(cleanDatabase);
afterAll(async () => {
  await cleanDatabase();
  await disconnectDatabase();
});

it("preserves homework creation, author-only lists and edits, and soft deletion", async () => {
  const school = await seedSchoolContext({ schoolCode: "HWK" });
  const teacher = await createTestTeacher(school.school.id);
  const teacherUser = await createTestUser(school.school.id, "TEACHER", { teacherId: teacher.id });
  const adminAuth = authHeader((await loginAs(school.admin.email)).token);
  const teacherAuth = authHeader((await loginAs(teacherUser.email)).token);
  const subject = await fixturePrisma.subject.create({
    data: { gradeId: school.grade.id, name: "English", fullTheoryMarks: 100 },
  });
  const base = {
    title: "Read chapter one", sectionId: school.section.id, subjectId: subject.id,
    academicYearId: school.year.id, assignedDate: "2081/01/02",
  };
  const create = (auth: string) => request(app).post("/homework").set("Authorization", auth).send(base);
  await create(teacherAuth).expect(403, { error: "You are not assigned to this section/subject" });
  await fixturePrisma.teacherAssignment.create({
    data: { teacherId: teacher.id, sectionId: school.section.id, subjectId: subject.id },
  });
  const assigned = (await create(teacherAuth).expect(201)).body.data;
  const adminAssigned = (await create(adminAuth).expect(201)).body.data;
  expect(assigned).toMatchObject({
    ...base, description: null, dueDate: null, subject: { id: subject.id, name: subject.name },
    section: { id: school.section.id, grade: { name: school.grade.name } }, assignedBy: { email: teacherUser.email },
  });

  const list = () => request(app).get("/homework").query({ sectionId: school.section.id }).set("Authorization", teacherAuth);
  expect((await list().expect(200)).body.data.map(row => row.id)).toEqual([assigned.id]);
  const adminPath = "/homework/" + adminAssigned.id;
  await request(app).get(adminPath).set("Authorization", teacherAuth).expect(200);
  await request(app).put(adminPath).set("Authorization", teacherAuth).send({ title: "" })
    .expect(403, { error: "You can only edit homework you created" });
  await request(app).delete(adminPath).set("Authorization", teacherAuth)
    .expect(403, { error: "You can only delete homework you created" });

  const ownPath = "/homework/" + assigned.id;
  const edited = await request(app).put(ownPath).set("Authorization", teacherAuth).send({ title: "New title" }).expect(200);
  expect(edited.body.data).toMatchObject({ id: assigned.id, title: "New title" });
  await request(app).delete(ownPath).set("Authorization", teacherAuth).expect(200, { data: { message: "Homework removed" } });
  await list().expect(200, { data: [] });
  expect((await request(app).get(ownPath).set("Authorization", adminAuth).expect(200)).body.data.isActive).toBe(false);
});
