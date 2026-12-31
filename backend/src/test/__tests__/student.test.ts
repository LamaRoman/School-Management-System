/**
 * Student Integration Tests
 *
 * Tests student CRUD, multi-tenancy data isolation, role-based access,
 * search functionality, and input validation.
 */

import request from "supertest";
import sharp from "sharp";
import {
  app,
  fixturePrisma,
  cleanDatabase,
  disconnectDatabase,
  seedSchoolContext,
  createTestSchool,
  createTestUser,
  createTestAcademicYear,
  createTestGrade,
  createTestSection,
  createTestStudent,
  createTestTeacher,
  loginAs,
  authHeader,
} from "../helpers";

// ─── Shared state ───────────────────────────────────────
let ctx: Awaited<ReturnType<typeof seedSchoolContext>>;
let adminToken: string;
let accountantToken: string;

beforeAll(async () => {
  await cleanDatabase();
  ctx = await seedSchoolContext({
    schoolName: "Student Test School",
    schoolCode: "STS",
    yearBS: "2081",
    gradeName: "Grade I",
    sectionName: "A",
    studentName: "Existing Student",
    adminEmail: "admin@studenttest.com",
    adminPassword: "Test@123",
  });
  const loginResult = await loginAs("admin@studenttest.com");
  adminToken = loginResult.token;
  await createTestUser(ctx.school.id,"ACCOUNTANT",{email:"accountant@studenttest.com"});
  accountantToken=(await loginAs("accountant@studenttest.com")).token;
});

afterAll(async () => {
  await cleanDatabase();
  await disconnectDatabase();
});

// ─── CREATE STUDENT ─────────────────────────────────────────────────────────────

describe("POST /students", () => {
  it("should create a student (admin only)", async () => {
    const res = await request(app)
      .post("/students")
      .set("Authorization", authHeader(adminToken))
      .send({
        name: "New Student",
        sectionId: ctx.section.id,
        gender: "Female",
        fatherName: "Father Name",
        guardianPhone: "9801234567",
        address: "Kathmandu",
      })
      .expect(201);

    expect(res.body.data.name).toBe("New Student");
    expect(res.body.data.sectionId).toBe(ctx.section.id);
    expect(res.body.data.gender).toBe("Female");
  });

  it("creates an enrollment record without a student login", async () => {
    const res = await request(app)
      .post("/students")
      .set("Authorization", authHeader(adminToken))
      .send({
        name: "Auto Account Student",
        sectionId: ctx.section.id,
      })
      .expect(201);

    // Check that a user account was created for this student
    const user = await fixturePrisma.user.findFirst({
      where: { studentId: res.body.data.id },
    });
    expect(user).toBeNull();
    expect(await fixturePrisma.admission.findFirst({ where: {
      studentName: res.body.data.name, academicYearId: ctx.year.id, status: "ENROLLED",
    } })).not.toBeNull();
  });

  it("should reject student creation with empty name", async () => {
    await request(app)
      .post("/students")
      .set("Authorization", authHeader(adminToken))
      .send({
        name: "",
        sectionId: ctx.section.id,
      })
      .expect(400);
  });

  it("should reject student creation with missing sectionId", async () => {
    await request(app)
      .post("/students")
      .set("Authorization", authHeader(adminToken))
      .send({
        name: "No Section Student",
      })
      .expect(400);
  });

  it("should reject when section belongs to another school", async () => {
    // Create a section in a different school
    const otherSchool = await createTestSchool({ name: "Other School", code: "OS2" });
    const otherYear = await createTestAcademicYear(otherSchool.id, { yearBS: "2081" });
    const otherGrade = await createTestGrade(otherYear.id, { name: "Grade I" });
    const otherSection = await createTestSection(otherGrade.id, { name: "A" });

    await request(app)
      .post("/students")
      .set("Authorization", authHeader(adminToken))
      .send({
        name: "Cross School Student",
        sectionId: otherSection.id,
      })
      .expect(404); // verifySection fails for wrong school
  });
});

// ─── LIST STUDENTS ──────────────────────────────────────────────────────────────

describe("GET /students", () => {
  it("should list students for admin", async () => {
    const res = await request(app)
      .get("/students")
      .set("Authorization", authHeader(adminToken))
      .expect(200);

    expect(Array.isArray(res.body.data)).toBe(true);
    expect(res.body.data.length).toBeGreaterThanOrEqual(1);
    // All returned students should have section info
    for (const student of res.body.data) {
      expect(student).toHaveProperty("section");
      expect(student.section).toHaveProperty("grade");
    }
  });

  it("should omit photo from the roster but keep it on the detail route", async () => {
    const student = await createTestStudent(ctx.section.id, {
      name: "Photographed Student",
      photo: "data:image/png;base64,iVBORw0KGgo=",
    });

    const list = await request(app)
      .get("/students")
      .query({ sectionId: ctx.section.id })
      .set("Authorization", authHeader(adminToken))
      .expect(200);

    const listed = list.body.data.find((s: any) => s.id === student.id);
    expect(listed).toBeDefined();
    expect(listed).not.toHaveProperty("photo");

    const detail = await request(app)
      .get(`/students/${student.id}`)
      .set("Authorization", authHeader(adminToken))
      .expect(200);

    expect(detail.body.data.photo).toBe("data:image/png;base64,iVBORw0KGgo=");
  });

  it("should filter by sectionId", async () => {
    const res = await request(app)
      .get("/students")
      .query({ sectionId: ctx.section.id })
      .set("Authorization", authHeader(adminToken))
      .expect(200);

    for (const student of res.body.data) {
      expect(student.sectionId).toBe(ctx.section.id);
    }
  });

  it("should search by name (case-insensitive)", async () => {
    const res = await request(app)
      .get("/students")
      .query({ search: "existing" })
      .set("Authorization", authHeader(adminToken))
      .expect(200);

    expect(res.body.data.length).toBeGreaterThanOrEqual(1);
    expect(res.body.data.some((s: any) => s.name === "Existing Student")).toBe(true);
  });

  it("should return empty for non-matching search", async () => {
    const res = await request(app)
      .get("/students")
      .query({ search: "zzz_no_match_zzz" })
      .set("Authorization", authHeader(adminToken))
      .expect(200);

    expect(res.body.data.length).toBe(0);
  });
});

// ─── GET SINGLE STUDENT ─────────────────────────────────────────────────────────

describe("GET /students/:id", () => {
  it("should return student with marks and attendance", async () => {
    const res = await request(app)
      .get(`/students/${ctx.student.id}`)
      .set("Authorization", authHeader(adminToken))
      .expect(200);

    expect(res.body.data.id).toBe(ctx.student.id);
    expect(res.body.data.name).toBe("Existing Student");
    expect(res.body.data).toHaveProperty("section");
    expect(res.body.data).toHaveProperty("marks");
    expect(res.body.data).toHaveProperty("attendances");
  });

  it("should return 404 for non-existent student", async () => {
    await request(app)
      .get("/students/nonexistent-id-12345")
      .set("Authorization", authHeader(adminToken))
      .expect(404);
  });
});

// ─── UPDATE STUDENT ─────────────────────────────────────────────────────────────

describe("PUT /students/:id", () => {
  it("should update student fields", async () => {
    const res = await request(app)
      .put(`/students/${ctx.student.id}`)
      .set("Authorization", authHeader(adminToken))
      .send({
        name: "Updated Name",
        address: "Pokhara",
      })
      .expect(200);

    expect(res.body.data.name).toBe("Updated Name");
    expect(res.body.data.address).toBe("Pokhara");
  });
});

// ─── DELETE STUDENT ─────────────────────────────────────────────────────────────

describe("DELETE /students/:id", () => {
  let deleteStudentId: string;

  beforeAll(async () => {
    const student = await createTestStudent(ctx.section.id, {
      name: "Delete Me Student",
    });
    deleteStudentId = student.id;
  });

  it("should deactivate a student (accountant only)", async () => {
    await request(app).delete(`/students/${deleteStudentId}`).set("Authorization",authHeader(adminToken)).expect(403);
    await request(app)
      .delete(`/students/${deleteStudentId}`)
      .set("Authorization", authHeader(accountantToken))
      .expect(200);

    // Verify student is deactivated
    const student = await fixturePrisma.student.findUnique({ where: { id: deleteStudentId } });
    expect(student!.isActive).toBe(false);
  });
});

// ─── MULTI-TENANCY ISOLATION ────────────────────────────────────────────────────

describe("Multi-tenancy student isolation", () => {
  let otherStudentId: string;

  beforeAll(async () => {
    const otherCtx = await seedSchoolContext({
      schoolName: "Isolated School",
      schoolCode: "ISO",
      yearBS: "2081",
      gradeName: "Grade I",
      sectionName: "A",
      studentName: "Other School Student",
      adminEmail: "admin@isolated.com",
      adminPassword: "Test@123",
    });
    otherStudentId = otherCtx.student.id;
  });

  it("should not list other school's students", async () => {
    const res = await request(app)
      .get("/students")
      .set("Authorization", authHeader(adminToken))
      .expect(200);

    const hasOtherStudent = res.body.data.some((s: any) => s.id === otherStudentId);
    expect(hasOtherStudent).toBe(false);
  });

  it("should not access other school's student by ID", async () => {
    await request(app)
      .get(`/students/${otherStudentId}`)
      .set("Authorization", authHeader(adminToken))
      .expect(404); // verifyStudent fails for wrong school
  });

  it("should not delete other school's student", async () => {
    await request(app)
      .delete(`/students/${otherStudentId}`)
      .set("Authorization", authHeader(accountantToken))
      .expect(404);
  });
});

// ─── ROLE AUTHORIZATION ─────────────────────────────────────────────────────────

describe("Student role authorization", () => {
  let teacherToken: string;

  beforeAll(async () => {
    // Create a teacher with assignment to the test section
    const teacher = await createTestTeacher(ctx.school.id, {
      name: "Section Teacher",
    });
    await createTestUser(ctx.school.id, "TEACHER", {
      email: "teacher@studenttest.com",
      password: "Test@123",
      teacherId: teacher.id,
    });
    // Assign teacher to the test section
    await fixturePrisma.teacherAssignment.create({
      data: {
        teacherId: teacher.id,
        sectionId: ctx.section.id,
        isClassTeacher: true,
      },
    });
    teacherToken = (await loginAs("teacher@studenttest.com")).token;
  });

  it("should allow teacher to list students in assigned sections", async () => {
    const res = await request(app)
      .get("/students")
      .set("Authorization", authHeader(teacherToken))
      .expect(200);

    expect(Array.isArray(res.body.data)).toBe(true);
    // All returned students should be in the teacher's assigned section
    for (const student of res.body.data) {
      expect(student.sectionId).toBe(ctx.section.id);
    }
  });

  it("should deny teacher from creating students", async () => {
    await request(app)
      .post("/students")
      .set("Authorization", authHeader(teacherToken))
      .send({
        name: "Teacher Created Student",
        sectionId: ctx.section.id,
      })
      .expect(403);
  });

  it("should deny teacher from deleting students", async () => {
    // Create a student to try to delete
    const student = await createTestStudent(ctx.section.id, { name: "Undeletable" });

    await request(app)
      .delete(`/students/${student.id}`)
      .set("Authorization", authHeader(teacherToken))
      .expect(403);
  });

  it("should deny unauthenticated access", async () => {
    await request(app)
      .get("/students")
      .expect(401);
  });
});


it("enrolls an approved applicant exactly once when several requests arrive together", async () => {
  const accountant = await createTestUser(ctx.school.id, "ACCOUNTANT");
  const auth = authHeader((await loginAs(accountant.email)).token);
  const studentName = "Concurrent Enrollment Applicant";
  const bytes = await sharp({ create: { width: 8, height: 10, channels: 3, background: "green" } }).webp().toBuffer();
  const photo = "data:image/webp;base64," + bytes.toString("base64");
  const admission = await request(app).post("/admissions").set("Authorization", auth).send({
    studentName, photo, appliedDate: "2081/01/05", academicYearId: ctx.year.id,
    applyingForGradeId: ctx.grade.id, guardianName: "Enrollment Guardian",
  }).expect(201);
  const path = `/admissions/${admission.body.data.id}`;
  const admissionId = admission.body.data.id;
  expect(await fixturePrisma.admissionPhoto.findUnique({ where: { admissionId } })).toMatchObject({ photo });
  const roster = await request(app).get("/admissions").set("Authorization", auth).expect(200);
  expect(roster.text).not.toContain(photo);
  await request(app).post(path + "/enroll").set("Authorization", auth).send({ sectionId: ctx.section.id }).expect(409);
  expect(await fixturePrisma.admissionPhoto.findUnique({ where: { admissionId } })).toMatchObject({ photo });
  await request(app).post(`${path}/approve`).set("Authorization", auth).send({ reviewedDate: "2081/01/06" }).expect(200);
  const attempts = await Promise.all([1, 2, 3].map(() => request(app)
    .post(`${path}/enroll`).set("Authorization", auth).send({ sectionId: ctx.section.id })));
  expect(attempts.map(attempt => attempt.status).sort()).toEqual([200, 409, 409]);
  const winner = attempts.find(attempt => attempt.status === 200)!;
  expect(winner.body.data).not.toHaveProperty("accountCreated");
  expect(await fixturePrisma.user.count({ where: { studentId: winner.body.data.studentId } })).toBe(0);
  const students = await fixturePrisma.student.findMany({ where: { name: studentName, sectionId: ctx.section.id } });
  expect(await fixturePrisma.admissionPhoto.findUnique({ where: { admissionId } })).toBeNull();
  expect(students).toMatchObject([{ id: winner.body.data.studentId, photo, guardianName: "Enrollment Guardian" }]);
});

it("keeps application photos optional and rejects invalid or oversized photos before creating a record", async () => {
  const auth = authHeader(adminToken);
  const application = { studentName: "Optional photo", academicYearId: ctx.year.id, applyingForGradeId: ctx.grade.id, appliedDate: "2081/01/08" };
  for (const photo of ["data:image/jpeg;base64,AAAA", "data:image/webp;base64," + Buffer.alloc(300 * 1024).toString("base64")]) {
    await request(app).post("/admissions").set("Authorization", auth).send({ ...application, photo }).expect(400);
  }
  expect(await fixturePrisma.admission.count({ where: { studentName: application.studentName } })).toBe(0);
  const { body } = await request(app).post("/admissions").set("Authorization", auth).send(application).expect(201);
  const path = "/admissions/" + body.data.id;
  await request(app).post(path + "/approve").set("Authorization", auth).send({ reviewedDate: "2081/01/09" }).expect(200);
  const enrolled = await request(app).post(path + "/enroll").set("Authorization", auth).send({ sectionId: ctx.section.id }).expect(200);
  expect((await fixturePrisma.student.findUniqueOrThrow({ where: { id: enrolled.body.data.studentId } })).photo).toBeNull();
});

it("cleans up an application photo when the pending application is deleted", async () => {
  const auth = authHeader(adminToken);
  const bytes = await sharp({ create: { width: 6, height: 8, channels: 3, background: "blue" } }).png().toBuffer();
  const { body } = await request(app).post("/admissions").set("Authorization", auth).send({
    studentName: "Deleted application", appliedDate: "2081/01/08", academicYearId: ctx.year.id,
    applyingForGradeId: ctx.grade.id, photo: "data:image/png;base64," + bytes.toString("base64"),
  }).expect(201);
  await request(app).delete("/admissions/" + body.data.id).set("Authorization", auth).expect(200);
  expect(await fixturePrisma.admissionPhoto.findUnique({ where: { admissionId: body.data.id } })).toBeNull();
});

it("requires the dedicated admissions transfer endpoint for section changes", async () => {
  const student = await createTestStudent(ctx.section.id, { name: "Moving student" });
  const target = await createTestSection(ctx.grade.id, { name: "Transfer destination" });
  const foreign = await createTestSchool({ code: "STF" });
  const foreignYear = await createTestAcademicYear(foreign.id);
  const foreignGrade = await createTestGrade(foreignYear.id);
  const foreignSection = await createTestSection(foreignGrade.id);
  const path = "/students/" + student.id;
  const auth = authHeader(adminToken);

  await request(app).put(path).set("Authorization", auth).send({ sectionId: target.id }).expect(403);
  await request(app).put(path).set("Authorization", auth).send({ sectionId: foreignSection.id }).expect(404, {
    error: "Section not found or access denied",
  });
  expect((await fixturePrisma.student.findUniqueOrThrow({ where: { id: student.id } })).sectionId).toBe(ctx.section.id);
});
