import request from "supertest";
import {
  app, authHeader, cleanDatabase, createTestSection, createTestStudent, createTestTeacher,
  createTestUser, disconnectDatabase, loginAs, fixturePrisma, seedSchoolContext,
} from "../helpers";

async function demoSchool(code: string) {
  const context = await seedSchoolContext({ schoolCode: code, yearBS: "2083", gradeName: "Grade V" });
  const teacher = await createTestTeacher(context.school.id);
  const teacherUser = await createTestUser(context.school.id, "TEACHER", { teacherId: teacher.id });
  const subject = await fixturePrisma.subject.create({
    data: { name: "English", gradeId: context.grade.id, fullTheoryMarks: 100, fullPracticalMarks: 0 },
  });
  const exam = await fixturePrisma.examType.create({ data: { name: "First Terminal", academicYearId: context.year.id } });
  const adminAuth = authHeader((await loginAs(context.admin.email)).token);
  const teacherAuth = authHeader((await loginAs(teacherUser.email)).token);
  return { ...context, teacher, subject, exam, adminAuth, teacherAuth };
}

let first: Awaited<ReturnType<typeof demoSchool>>;
let second: typeof first;

beforeAll(async () => {
  await cleanDatabase();
  first = await demoSchool("TAA");
  second = await demoSchool("TAB");
});

afterAll(async () => {
  await cleanDatabase();
  await disconnectDatabase();
});

it("keeps teacher assignment lists inside each school when filtering", async () => {
  for (const school of [first, second]) {
    await fixturePrisma.teacherAssignment.create({
      data: { teacherId: school.teacher.id, sectionId: school.section.id, isClassTeacher: true },
    });
  }
  for (const [own, outside] of [[first, second], [second, first]]) {
    const get = () => request(app).get("/teacher-assignments").set("Authorization", own.adminAuth);
    const all = (await get().expect(200)).body.data;
    const filtered = (await get().query({ gradeId: own.grade.id }).expect(200)).body.data;
    expect(filtered).toEqual(all);
    expect(all.map(assignment => assignment.teacher.id)).toEqual([own.teacher.id]);
    const outsideFilter = (await get().query({ gradeId: outside.grade.id }).expect(200)).body.data;
    expect(outsideFilter).toEqual([]);
  }
});

it("stops expired attendance and marks saves without affecting current assignments or admin saves", async () => {
  const temporary = await createTestSection(first.grade.id, { name: "B" });
  const student = await createTestStudent(temporary.id);
  const grants = await fixturePrisma.teacherAssignment.createMany({
    data: [
      { teacherId: first.teacher.id, sectionId: temporary.id, isClassTeacher: true, isTemporary: true, expiresAt: new Date(Date.now() + 60_000) },
      { teacherId: first.teacher.id, sectionId: temporary.id, subjectId: first.subject.id, isTemporary: true, expiresAt: new Date(Date.now() + 60_000) },
      { teacherId: first.teacher.id, sectionId: first.section.id, subjectId: first.subject.id },
    ],
  });
  expect(grants.count).toBe(3);
  const attendance = (authorization: string, status: string) =>
    request(app).post("/daily-attendance/bulk").set("Authorization", authorization).send({
      sectionId: temporary.id, date: "2083/08/24", academicYearId: first.year.id,
      records: [{ studentId: student.id, status }],
    });
  const marks = (authorization: string, studentId: string, theoryMarks: number) =>
    request(app).post("/marks/bulk").set("Authorization", authorization).send({
      subjectId: first.subject.id, examTypeId: first.exam.id, academicYearId: first.year.id,
      marks: [{ studentId, theoryMarks }],
    });

  await attendance(first.teacherAuth, "PRESENT").expect(200);
  await marks(first.teacherAuth, student.id, 80).expect(200);
  await fixturePrisma.teacherAssignment.updateMany({
    where: { teacherId: first.teacher.id, sectionId: temporary.id },
    data: { expiresAt: new Date(Date.now() - 1_000) },
  });
  const mine = (await request(app).get("/teacher-assignments/my").set("Authorization", first.teacherAuth).expect(200)).body.data;
  expect(mine.classTeacherSections.map(assignment => assignment.sectionId)).not.toContain(temporary.id);
  expect(mine.subjectAssignments.map(assignment => assignment.sectionId)).toEqual([first.section.id]);

  await attendance(first.teacherAuth, "ABSENT").expect(403);
  await marks(first.teacherAuth, student.id, 10).expect(403);
  expect(await fixturePrisma.dailyAttendance.findFirst({ where: { studentId: student.id } })).toMatchObject({ status: "PRESENT" });
  expect(await fixturePrisma.mark.findFirst({ where: { studentId: student.id } })).toMatchObject({ theoryMarks: 80 });

  await marks(first.teacherAuth, first.student.id, 70).expect(200);
  await attendance(first.adminAuth, "ABSENT").expect(200);
  await marks(first.adminAuth, student.id, 90).expect(200);
});

it("preserves removal and revocation responses and keeps writes inside the school", async () => {
  const section = await createTestSection(first.grade.id, { name: "Revocation section" });
  const temporary = await fixturePrisma.teacherAssignment.create({
    data: { teacherId: first.teacher.id, sectionId: section.id, subjectId: first.subject.id, isTemporary: true },
  });
  const permanent = await fixturePrisma.teacherAssignment.create({
    data: { teacherId: first.teacher.id, sectionId: section.id, isClassTeacher: true },
  });
  const temporaryPath = "/teacher-assignments/" + temporary.id;
  const permanentPath = "/teacher-assignments/" + permanent.id;
  const revoke = (path: string, auth: string) => request(app).post(path + "/revoke").set("Authorization", auth);

  await revoke(temporaryPath, second.adminAuth).expect(404, { error: "Assignment not found" });
  await request(app).delete(permanentPath).set("Authorization", second.adminAuth)
    .expect(404, { error: "Assignment not found" });
  await revoke(permanentPath, first.adminAuth).expect(400, { error: "Can only revoke temporary assignments" });

  await revoke(temporaryPath, first.adminAuth).expect(200, { data: { message: "Temporary access revoked" } });
  const mine = (await request(app).get("/teacher-assignments/my").set("Authorization", first.teacherAuth).expect(200)).body.data;
  expect(mine.subjectAssignments.map(assignment => assignment.assignmentId)).not.toContain(temporary.id);
  expect(mine.classTeacherSections.map(assignment => assignment.assignmentId)).toContain(permanent.id);
  await request(app).delete(permanentPath).set("Authorization", first.adminAuth)
    .expect(200, { data: { message: "Assignment removed" } });
});
