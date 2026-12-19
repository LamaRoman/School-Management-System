import request from "supertest";
import { app, authHeader, cleanDatabase, disconnectDatabase, loginAs, prisma, seedSchoolContext } from "../helpers";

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
  const exam = await prisma.examType.create({ data: { academicYearId, name: "First term" } });
  const subject = await prisma.subject.create({ data: { gradeId, name: "English", fullTheoryMarks: 100 } });
  const original = await prisma.examRoutine.create({
    data: { examTypeId: exam.id, gradeId, subjectId: subject.id, examDate: "2081/02/08" },
  });
  const post = (route: string) => request(app).post(route).set("Authorization", auth);

  const duplicate = { subjectId: subject.id, examDate: "2081/02/09" };
  await post("/exam-routine/bulk").send({ examTypeId: exam.id, gradeId, entries: [duplicate, duplicate] }).expect(409);
  const persisted = await prisma.examRoutine.findMany({ where: { examTypeId: exam.id, gradeId } });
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
  const { body: { data: allocations } } = await request(app).get("/seating/allocations").set("Authorization", auth)
    .query({ examTypeId: exam.id, academicYearId }).expect(200);
  expect(allocations).toMatchObject([{
    room: { id: room.id, capacity: 2 }, students: [{ id: school.student.id, seatNumber: 1 }], filled: 1,
  }]);
});
