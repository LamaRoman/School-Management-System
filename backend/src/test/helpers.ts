/**
 * Test Helpers for Zentara Shikshya Backend
 *
 * Provides:
 * - cleanDatabase()      — clears tables between test suites
 * - Factory functions     — create test entities with sensible defaults
 * - loginAs()            — authenticate via supertest and return tokens
 * - authHeader()         — build Authorization header from token
 */

import request from "supertest";
import bcrypt from "bcryptjs";
import app from "../app";
import { PrismaClient } from "@prisma/client";
import { env, sameDatabaseTarget } from "../config/env";
import { disconnectPurgeDatabase } from "../modules/schools/schoolDeletion.repository";
import prisma from "../utils/prisma";

// Fixtures use a dedicated client so the application can run as the restricted
// role while setup and cleanup can see all schools in the disposable database.
const appDatabase = new URL(env.DATABASE_URL);
const fixtureDatabase = new URL(process.env.TEST_FIXTURE_DATABASE_URL || env.DATABASE_URL);
const databaseName = decodeURIComponent(appDatabase.pathname.slice(1));

if (
  env.NODE_ENV !== "test" ||
  !/test/i.test(databaseName) ||
  !sameDatabaseTarget(appDatabase, fixtureDatabase)
) {
  throw new Error("App and fixture connections must point to the same dedicated test database and schema.");
}

export const fixturePrisma = new PrismaClient({
  datasources: { db: { url: fixtureDatabase.toString() } },
});

export async function cleanDatabase(): Promise<void> {
  // Order matters: children before parents to avoid FK violations.
  // $transaction ensures atomicity.
  await fixturePrisma.$transaction([
    // Auth / security tables
    fixturePrisma.tokenBlocklist.deleteMany(),
    fixturePrisma.loginAttempt.deleteMany(),
    fixturePrisma.refreshToken.deleteMany(),

    // Audit
    fixturePrisma.auditLog.deleteMany(),

    fixturePrisma.stockDocumentLine.deleteMany(),
    fixturePrisma.stockDocument.deleteMany(),
    fixturePrisma.stockItem.deleteMany(),
    fixturePrisma.stockCategory.deleteMany(),
    fixturePrisma.stockGroup.deleteMany(),
    fixturePrisma.bankReconciliationMatch.deleteMany(),
    fixturePrisma.accountingLine.deleteMany(),
    fixturePrisma.accountingJournal.deleteMany(),
    fixturePrisma.accountingLedger.deleteMany(),

    // Fee tables
    fixturePrisma.feePayment.deleteMany(),
    fixturePrisma.feeNotice.deleteMany(),
    fixturePrisma.studentFeeAssignment.deleteMany(),
    fixturePrisma.studentFeeOverride.deleteMany(),
    fixturePrisma.feeStructure.deleteMany(),
    fixturePrisma.receiptCounter.deleteMany(),
    fixturePrisma.feeCategory.deleteMany(),

    fixturePrisma.parentPaymentProof.deleteMany(),
    fixturePrisma.parentReportOverride.deleteMany(),
    fixturePrisma.parentPortalConfig.deleteMany(),
    // Parent-student links
    fixturePrisma.parentStudent.deleteMany(),

    // Academic tables
    fixturePrisma.seatAllocation.deleteMany(),
    fixturePrisma.examRoom.deleteMany(),
    fixturePrisma.examRoutine.deleteMany(),
    fixturePrisma.observationResult.deleteMany(),
    fixturePrisma.observationCategory.deleteMany(),
    fixturePrisma.dailyAttendance.deleteMany(),
    fixturePrisma.attendance.deleteMany(),
    fixturePrisma.consolidatedResult.deleteMany(),
    fixturePrisma.mark.deleteMany(),
    fixturePrisma.homework.deleteMany(),
    fixturePrisma.admission.deleteMany(),
    fixturePrisma.notice.deleteMany(),
    fixturePrisma.gradingPolicy.deleteMany(),
    fixturePrisma.examResultStatus.deleteMany(),
    fixturePrisma.teacherAssignment.deleteMany(),

    // Core entities (must come after their dependents)
    fixturePrisma.user.deleteMany(),
    fixturePrisma.student.deleteMany(),
    fixturePrisma.subject.deleteMany(),
    fixturePrisma.section.deleteMany(),
    fixturePrisma.examType.deleteMany(),
    fixturePrisma.grade.deleteMany(),
    fixturePrisma.teacher.deleteMany(),
    fixturePrisma.reportCardSettings.deleteMany(),
    fixturePrisma.academicYear.deleteMany(),
    fixturePrisma.school.deleteMany(),
  ]);
}

export async function disconnectDatabase(): Promise<void> {
  await Promise.all([fixturePrisma.$disconnect(), prisma.$disconnect(), disconnectPurgeDatabase()]);
}

// ─── Factory functions ──────────────────────────────────
// Every factory returns the created Prisma record.
// All take optional overrides so tests can customize specific fields.

let schoolCounter = 0;

export async function createTestSchool(overrides: Partial<{
  name: string;
  code: string;
  address: string;
  withoutSubscription: boolean;
}> = {}) {
  schoolCounter++;
  return fixturePrisma.school.create({
    data: {
      name: overrides.name ?? `Test School ${schoolCounter}`,
      code: overrides.code ?? `TS${schoolCounter}`,
      address: overrides.address ?? "Kathmandu",
      // Unrelated feature tests explicitly use a paid synthetic Pro school.
      ...(overrides.withoutSubscription ? {} : { subscription: { create: { paidPlan: "PRO", maxPlanEver: "PRO", periodStart: new Date(Date.now() - 86400000), periodEnd: new Date(Date.now() + 365 * 86400000) } } }),
    },
  });
}

export async function createTestUser(
  schoolId: string | null,
  role: "SUPER_ADMIN" | "ADMIN" | "ACCOUNTANT" | "TEACHER" | "STUDENT" | "PARENT",
  overrides: Partial<{
    email: string;
    password: string;
    isActive: boolean;
    emailVerifiedAt: Date | null;
    studentId: string;
    teacherId: string;
  }> = {},
) {
  const email = overrides.email ?? `${role.toLowerCase()}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}@test.com`;
  const plainPassword = overrides.password ?? "Test@123";
  const hashedPassword = await bcrypt.hash(plainPassword, 4); // low rounds for speed

  return fixturePrisma.user.create({
    data: {
      email,
      password: hashedPassword,
      role,
      schoolId,
      isActive: overrides.isActive ?? true,
      emailVerifiedAt: overrides.emailVerifiedAt === undefined && (role === "TEACHER" || role === "ACCOUNTANT")
        ? new Date()
        : overrides.emailVerifiedAt,
      studentId: overrides.studentId ?? undefined,
      teacherId: overrides.teacherId ?? undefined,
    },
  });
}

export async function createTestAcademicYear(
  schoolId: string,
  overrides: Partial<{
    yearBS: string;
    isActive: boolean;
  }> = {},
) {
  return fixturePrisma.academicYear.create({
    data: {
      schoolId,
      yearBS: overrides.yearBS ?? "2081",
      isActive: overrides.isActive ?? true,
    },
  });
}

export async function createTestGrade(
  academicYearId: string,
  overrides: Partial<{
    name: string;
    displayOrder: number;
  }> = {},
) {
  return fixturePrisma.grade.create({
    data: {
      name: overrides.name ?? "Grade I",
      displayOrder: overrides.displayOrder ?? 1,
      academicYearId,
    },
  });
}

export async function createTestSection(
  gradeId: string,
  overrides: Partial<{ name: string }> = {},
) {
  return fixturePrisma.section.create({
    data: {
      name: overrides.name ?? "A",
      gradeId,
    },
  });
}

export async function createTestStudent(
  sectionId: string,
  overrides: Partial<{
    name: string;
    rollNo: number;
    gender: string;
    photo: string;
  }> = {},
) {
  return fixturePrisma.student.create({
    data: {
      name: overrides.name ?? "Test Student",
      sectionId,
      rollNo: overrides.rollNo ?? undefined,
      gender: overrides.gender ?? "Male",
      photo: overrides.photo,
    },
  });
}

export async function createTestFeeCategory(
  schoolId: string,
  overrides: Partial<{
    name: string;
    description: string;
  }> = {},
) {
  return fixturePrisma.feeCategory.create({
    data: {
      schoolId,
      name: overrides.name ?? `Fee Category ${Date.now()}`,
      description: overrides.description ?? undefined,
    },
  });
}

export async function createTestTeacher(
  schoolId: string,
  overrides: Partial<{
    name: string;
    email: string;
  }> = {},
) {
  return fixturePrisma.teacher.create({
    data: {
      schoolId,
      name: overrides.name ?? "Test Teacher",
      email: overrides.email ?? undefined,
    },
  });
}

// ─── Auth helpers ───────────────────────────────────────

/**
 * Login via supertest and return { token, refreshToken, cookies, body }.
 * The `cookies` string can be set on subsequent requests to use cookie auth.
 */
export async function loginAs(email: string, password: string = "Test@123") {
  const res = await request(app)
    .post("/auth/login")
    .send({ email, password })
    .expect(200);

  const token: string = res.body.data.token;
  const refreshToken: string | undefined = res.body.data.refreshToken;

  // Extract Set-Cookie headers for cookie-based auth
  const cookies = res.headers["set-cookie"];

  return { token, refreshToken, cookies, body: res.body.data };
}

/**
 * Build an Authorization header value.
 */
export function authHeader(token: string): string {
  return `Bearer ${token}`;
}

// ─── Seed a full school context ─────────────────────────
// Creates school → academic year → grade → section → student → admin user.
// Returns everything needed for most integration tests.

export async function seedSchoolContext(overrides: Partial<{
  schoolName: string;
  schoolCode: string;
  yearBS: string;
  gradeName: string;
  sectionName: string;
  studentName: string;
  adminEmail: string;
  adminPassword: string;
  withoutSubscription: boolean;
}> = {}) {
  const school = await createTestSchool({
    name: overrides.schoolName,
    code: overrides.schoolCode,
    withoutSubscription: overrides.withoutSubscription,
  });
  const year = await createTestAcademicYear(school.id, {
    yearBS: overrides.yearBS,
  });
  const grade = await createTestGrade(year.id, {
    name: overrides.gradeName,
  });
  const section = await createTestSection(grade.id, {
    name: overrides.sectionName,
  });
  const student = await createTestStudent(section.id, {
    name: overrides.studentName,
  });

  const adminPassword = overrides.adminPassword ?? "Test@123";
  const admin = await createTestUser(school.id, "ADMIN", {
    email: overrides.adminEmail,
    password: adminPassword,
  });

  return { school, year, grade, section, student, admin, adminPassword };
}

// Re-export for convenience
export { app, prisma };
