import request from "supertest";
import {
  app, authHeader, cleanDatabase, createTestUser, disconnectDatabase, loginAs, prisma,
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
    return { id: result.school.id, auth: authHeader((await loginAs(email, password)).token) };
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
  const teacher = await prisma.teacher.findFirstOrThrow({ where: { schoolId: school.id } });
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

  await prisma.teacherAssignment.update({
    where: { id: assignment.id }, data: { isTemporary: true, expiresAt: new Date(0) },
  });
  expect((await progress()).assignments).toBe(false);
  await create("/academic-years", { yearBS: "2084", isActive: true });
  expect(await progress()).toEqual({ ...blank, academicYear: true, teachers: true });
});
