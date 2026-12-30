import request from "supertest";
import { app, authHeader, cleanDatabase, createTestAcademicYear, createTestGrade, createTestSection, createTestUser, disconnectDatabase, loginAs, fixturePrisma, seedSchoolContext } from "../helpers";

beforeAll(cleanDatabase);
afterAll(async () => {
  await cleanDatabase();
  await disconnectDatabase();
});

it("keeps the old exam routine when a replacement fails and preserves seating responses", async () => {
  const school = await seedSchoolContext({ schoolCode: "EXOPS" });
  const auth = authHeader((await loginAs(school.admin.email)).token);
  const { id: gradeId } = school.grade;
  const academicYearId = school.year.id;
  const exam = await fixturePrisma.examType.create({ data: { academicYearId, name: "First term" } });
  const subject = await fixturePrisma.subject.create({ data: { gradeId, name: "English", fullTheoryMarks: 100 } });
  const original = await fixturePrisma.examRoutine.create({
    data: { examTypeId: exam.id, gradeId, subjectId: subject.id, examDate: "2081/02/08" },
  });
  const post = (route: string) => request(app).post(route).set("Authorization", auth);

  const duplicate = { subjectId: subject.id, examDate: "2081/02/09" };
  await post("/exam-routine/bulk").send({ examTypeId: exam.id, gradeId, entries: [duplicate, duplicate] }).expect(409);
  const persisted = await fixturePrisma.examRoutine.findMany({ where: { examTypeId: exam.id, gradeId } });
  expect(persisted.map(row => row.id)).toEqual([original.id]);
  await post("/exam-routine/bulk").send({ examTypeId: exam.id, gradeId, entries: [duplicate] })
    .expect(201, { data: { message: "1 exam routine entries saved" } });

  const { body: { data: room } } = await post("/seating/rooms").send({ name: "Room A", capacity: 2 }).expect(201);
  const seating = { examTypeId: exam.id, academicYearId, gradeIds: [gradeId], method: "sequential" };
  const generate = () => post("/seating/generate").send(seating);
  for (let attempt = 0; attempt < 2; attempt++) {
    await generate().expect(200, {
      data: {
        message: "Seating arrangement generated for 1 students across 1 rooms",
        totalStudents: 1, method: "sequential", rooms: [{ room: "Room A", assigned: 1, capacity: 2 }],
      },
    });
  }
  await request(app).get("/seating/allocations").set("Authorization", auth)
    .expect(400, { error: "examTypeId and academicYearId are required" });
  await request(app).get("/grade-sheet/term").set("Authorization", auth)
    .expect(400, { error: "sectionId, examTypeId, and academicYearId are required" });
  await request(app).put("/exam-types/unknown").set("Authorization", auth).send({ name: "" })
    .expect(404, { error: "Exam type not found or access denied" });

  const { body: { data: allocations } } = await request(app).get("/seating/allocations").set("Authorization", auth)
    .query({ examTypeId: exam.id, academicYearId }).expect(200);
  expect(allocations).toMatchObject([{
    room: { id: room.id, capacity: 2 }, students: [{ id: school.student.id, seatNumber: 1 }], filled: 1,
  }]);
});

it("preserves an exam seat's original grade, section and roll after transfer and promotion", async () => {
  const { school, admin, year, grade, section, student } = await seedSchoolContext({ schoolCode: "SEATQA" });
  const auth = authHeader((await loginAs(admin.email)).token);
  const exam = await fixturePrisma.examType.create({ data: { academicYearId: year.id, name: "First Terminal" } });
  const room = (await request(app).post("/seating/rooms").set("Authorization", auth)
    .send({ name: "Historic Room", capacity: 4 }).expect(201)).body.data;
  await request(app).post("/seating/generate").set("Authorization", auth)
    .send({ examTypeId: exam.id, academicYearId: year.id, gradeIds: [grade.id], method: "sequential" }).expect(200);
  const original = { id: student.id, className: grade.name, section: section.name, rollNo: student.rollNo, seatNumber: 1 };
  const allocated = async () => (await request(app).get("/seating/allocations").set("Authorization", auth)
    .query({ examTypeId: exam.id, academicYearId: year.id }).expect(200)).body.data;

  const moved = await createTestSection(grade.id, { name: "Moved" });
  const accountant = await createTestUser(school.id,"ACCOUNTANT");
  const accountantAuth = authHeader((await loginAs(accountant.email)).token);
  await request(app).post("/admissions/placements/transfer").set("Authorization", accountantAuth)
    .send({ studentId: student.id, newSectionId: moved.id, rollNo: 12 }).expect(200);
  expect(await allocated()).toMatchObject([{ students: [original] }]);
  const nextYear = await createTestAcademicYear(school.id, { yearBS: "2084" });
  const nextGrade = await createTestGrade(nextYear.id, { name: "Next Grade", displayOrder: grade.displayOrder + 1 });
  const nextSection = await createTestSection(nextGrade.id);

  await fixturePrisma.academicYear.update({where:{id:year.id},data:{isActive:false}});
  await request(app).post("/admissions/placements/returning").set("Authorization",accountantAuth).send({studentId:student.id,newSectionId:nextSection.id,rollNo:12,feeStartMonth:"Baisakh"}).expect(200);
  await request(app).delete(`/seating/rooms/${room.id}`).set("Authorization", auth).expect(200);
  expect(await allocated()).toMatchObject([{ room: { id: room.id }, students: [original] }]);
});

it("scopes exam routines and grading policies with and without optional filters", async () => {
  async function seedExam(schoolCode: string, adminEmail: string) {
    const { admin, grade, year } = await seedSchoolContext({ schoolCode, adminEmail });
    const exam = await fixturePrisma.examType.create({ data: { academicYearId: year.id, name: "First term" } });
    const subject = await fixturePrisma.subject.create({ data: { gradeId: grade.id, name: "English", fullTheoryMarks: 100 } });
    const routine = await fixturePrisma.examRoutine.create({
      data: { examTypeId: exam.id, gradeId: grade.id, subjectId: subject.id, examDate: "2081/02/08" },
    });
    const policy = await fixturePrisma.gradingPolicy.create({
      data: { examTypeId: exam.id, gradeId: grade.id, weightagePercent: 100 },
    });
    return { admin, grade, exam, subject, routine, policy };
  }

  const local = await seedExam("EXSCOPEA", "exam-scope-a@example.test");
  const other = await seedExam("EXSCOPEB", "exam-scope-b@example.test");

  // Legacy records can reference a foreign subject or exam through separate foreign keys.
  await fixturePrisma.examRoutine.createMany({ data: [
    { examTypeId: local.exam.id, gradeId: local.grade.id, subjectId: other.subject.id, examDate: "2081/02/09" },
    { examTypeId: other.exam.id, gradeId: local.grade.id, subjectId: local.subject.id, examDate: "2081/02/09" },
  ] });
  await fixturePrisma.gradingPolicy.create({
    data: { examTypeId: other.exam.id, gradeId: local.grade.id, weightagePercent: 100 },
  });

  const auth = authHeader((await loginAs(local.admin.email)).token);
  const get = (path: string) => request(app).get(path).set("Authorization", auth);
  const expectIds = (response: { body: { data: { id: string }[] } }, expectedId: string) => {
    expect(response.body.data.map(({ id }) => id)).toEqual([expectedId]);
  };

  for (const filters of [{}, { gradeId: local.grade.id }, { examTypeId: local.exam.id }]) {
    expectIds(await get("/exam-routine").query(filters).expect(200), local.routine.id);
  }
  for (const filters of [{}, { gradeId: local.grade.id }]) {
    expectIds(await get("/grading-policy").query(filters).expect(200), local.policy.id);
  }

  await get("/exam-routine").query({ gradeId: other.grade.id })
    .expect(404, { error: "Grade not found or access denied" });
  await get("/exam-routine").query({ examTypeId: other.exam.id })
    .expect(404, { error: "Exam type not found or access denied" });
  await get("/grading-policy").query({ gradeId: other.grade.id })
    .expect(404, { error: "Grade not found or access denied" });
});
