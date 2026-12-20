import { PrismaClient } from "@prisma/client";
import request from "supertest";
import { env } from "../../config/env";
import { todayInNepalBS } from "../../modules/fees/payments/feeReceiptDate.service";
import { purgeDueSchools } from "../../modules/schools/schoolDeletion.service";
import { inSchoolTransaction } from "../../modules/schools/schoolTransaction";
import {
  app, authHeader, cleanDatabase, createTestFeeCategory, createTestUser,
  disconnectDatabase, fixturePrisma, loginAs, prisma, seedSchoolContext,
} from "../helpers";

const describePilot = process.env.TEST_FEE_NOTICE_RLS === "1" ? describe : describe.skip;

describePilot("Fee notice row-level security", () => {
  async function addSchool(code: string) {
    const date = todayInNepalBS();
    const context = await seedSchoolContext({ schoolCode: code, yearBS: date.slice(0, 4) });
    const { school, year, grade, student } = context;
    const accountant = await createTestUser(school.id, "ACCOUNTANT");
    const authorization = authHeader((await loginAs(accountant.email)).token);
    const category = await createTestFeeCategory(school.id, { name: "Tuition" });
    await fixturePrisma.feeStructure.create({
      data: {
        gradeId: grade.id, academicYearId: year.id, feeCategoryId: category.id, amount: 100, frequency: "MONTHLY",
      },
    });
    const issue = { studentId: student.id, academicYearId: year.id, month: "Baisakh" };
    const issued = await request(app).post("/fees/notices").set("Authorization", authorization).send(issue).expect(200);
    const notice = await fixturePrisma.feeNotice.findUniqueOrThrow({
      where: { schoolId_reference: { schoolId: school.id, reference: issued.body.data.reference } },
    });
    await request(app).post(`/fees/notices/${notice.id}/change`).set("Authorization", authorization)
      .send({ action: "REVISE", version: 1, reason: "Verify revision isolation" }).expect(200);
    const revision = await fixturePrisma.feeNoticeRevision.findUniqueOrThrow({
      where: { noticeId_version: { noticeId: notice.id, version: 1 } },
    });
    const paymentBody = {
      studentId: student.id, academicYearId: year.id, paymentDate: date, paymentMethod: "CASH",
      items: [{ feeCategoryId: category.id, amount: 25, paidMonth: "Baisakh" }],
    };
    const payment = await request(app).post("/fees/payments/bulk").set("Authorization", authorization)
      .send(code === "RLSA" ? { ...paymentBody, noticeReference: notice.reference } : paymentBody).expect(201);

    return { ...context, accountant, authorization, issue, notice, revision, receipt: payment.body.data.receiptNumber as string };
  }

  let a: Awaited<ReturnType<typeof addSchool>>;
  let b: Awaited<ReturnType<typeof addSchool>>;

  beforeAll(async () => {
    if (!process.env.TEST_FIXTURE_DATABASE_URL || !env.SCHOOL_PURGE_DATABASE_URL) {
      throw new Error("The RLS suite requires separate fixture and purge database connections.");
    }
    await cleanDatabase();
    a = await addSchool("RLSA");
    b = await addSchool("RLSB");
  });

  afterAll(async () => {
    await cleanDatabase();
    await disconnectDatabase();
  });

  function list(school: typeof a) {
    return request(app).get("/fees/notices").set("Authorization", school.authorization)
      .query({ academicYearId: school.year.id, register: "1" });
  }

  it("uses a restricted role and forces policies on both tables", async () => {
    const [role] = await prisma.$queryRaw<{ rolsuper: boolean; rolbypassrls: boolean; owns_table: boolean }[]>`
      SELECT rolsuper, rolbypassrls, EXISTS (
        SELECT 1 FROM pg_class
        WHERE oid IN ('public.fee_notices'::regclass, 'public.fee_notice_revisions'::regclass)
          AND pg_has_role(rolname, relowner, 'MEMBER')
      ) AS owns_table
      FROM pg_roles WHERE rolname = current_user
    `;
    expect(role).toEqual({ rolsuper: false, rolbypassrls: false, owns_table: false });
    const tables = await prisma.$queryRaw<{ relrowsecurity: boolean; relforcerowsecurity: boolean }[]>`
      SELECT relrowsecurity, relforcerowsecurity FROM pg_class
      WHERE oid IN ('public.fee_notices'::regclass, 'public.fee_notice_revisions'::regclass)
    `;
    expect(tables).toEqual(Array.from({ length: 2 }, () => ({ relrowsecurity: true, relforcerowsecurity: true })));
  });

  it("filters reads and writes without relying on a school predicate", async () => {
    await inSchoolTransaction(a.school.id, async tx => {
      expect(await tx.feeNotice.findMany({ select: { id: true } })).toEqual([{ id: a.notice.id }]);
      expect(await tx.feeNoticeRevision.findMany({ select: { id: true } })).toEqual([{ id: a.revision.id }]);
      expect(await tx.feeNotice.updateMany({ where: { id: b.notice.id }, data: { dueDate: "2081/01/05" } }))
        .toEqual({ count: 0 });
    });
    const foreignNotice = {
      schoolId: b.school.id, academicYearId: b.year.id, studentId: b.student.id, month: "Jestha",
      sequence: 1, reference: "Forbidden notice", issuedBy: b.accountant.id, snapshot: {},
    };
    await expect(inSchoolTransaction(a.school.id, tx => tx.feeNotice.create({ data: foreignNotice })))
      .rejects.toThrow(/row-level security/);
    await expect(inSchoolTransaction(a.school.id, tx => tx.feeNoticeRevision.create({
      data: { noticeId: b.notice.id, version: 2, snapshot: {}, reason: "Wrong school", action: "REVISE", actorId: a.accountant.id },
    }))).rejects.toThrow(/row-level security/);
    await expect(inSchoolTransaction(a.school.id, tx => tx.feeNotice.delete({ where: { id: a.notice.id } })))
      .rejects.toThrow(/permission denied/);
  });

  it("denies missing or blank context and clears scope on the same connection after commit and rollback", async () => {
    const url = new URL(env.DATABASE_URL);
    url.searchParams.set("connection_limit", "1");
    const oneConnection = new PrismaClient({ datasources: { db: { url: url.toString() } } });
    try {
      for (const rollback of [false, true]) {
        let backendPid: number;
        const transaction = inSchoolTransaction(a.school.id, async tx => {
          [{ pid: backendPid }] = await tx.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`;
          expect(await tx.feeNotice.findMany({ select: { id: true } })).toEqual([{ id: a.notice.id }]);
          if (rollback) throw new Error("Abort transaction for reuse check");
        }, undefined, oneConnection);
        if (rollback) await expect(transaction).rejects.toThrow("Abort transaction for reuse check");
        else await transaction;

        await oneConnection.$transaction(async tx => {
          const [session] = await tx.$queryRaw<{ pid: number; school: string | null }[]>`
            SELECT pg_backend_pid() AS pid, NULLIF(current_setting('app.school_id', true), '') AS school
          `;
          expect(session).toEqual({ pid: backendPid, school: null });
          expect(await tx.feeNotice.count()).toBe(0);
          expect(await tx.feeNoticeRevision.count()).toBe(0);
          await tx.$queryRaw`SELECT set_config('app.school_id', '', true)`;
          expect(await tx.feeNotice.updateMany({ data: { dueDate: "2081/01/05" } })).toEqual({ count: 0 });
        });
        await inSchoolTransaction(b.school.id, async tx => {
          expect(await tx.$queryRaw`SELECT pg_backend_pid() AS pid`).toEqual([{ pid: backendPid }]);
          expect(await tx.feeNotice.findMany({ select: { id: true } })).toEqual([{ id: b.notice.id }]);
          expect(await tx.feeNoticeRevision.findMany({ select: { id: true } })).toEqual([{ id: b.revision.id }]);
        }, undefined, oneConnection);
      }
    } finally {
      await oneConnection.$disconnect();
    }
  });

  it("takes the school from the signed-in account, including when client input names another school", async () => {
    await request(app).get("/fees/notices").query({ academicYearId: a.year.id }).expect(401);
    const response = await list(a).set("X-School-Id", b.school.id).query({ schoolId: b.school.id }).expect(200);
    expect(response.body.data.rows.map((row: { id: string }) => row.id)).toEqual([a.notice.id]);
    await request(app).post("/fees/notices").set("Authorization", a.authorization)
      .send({ ...a.issue, schoolId: b.school.id }).expect(200);
    await request(app).get(`/fees/notices/${b.notice.id}/history`)
      .set("Authorization", a.authorization).set("X-School-Id", b.school.id).expect(404);
  });

  it("keeps concurrent notice and reporting requests scoped to their school", async () => {
    const requests = Array.from({ length: 20 }, (_, index) => index % 2 === 0 ? a : b);
    await Promise.all(requests.map(async school => {
      const response = await list(school).expect(200);
      expect(response.body.data.rows.map((row: { id: string }) => row.id)).toEqual([school.notice.id]);
      const ledger = await request(app).get(`/fees/student-ledger/${school.student.id}`)
        .set("Authorization", school.authorization).query({ academicYearId: school.year.id }).expect(200);
      expect(ledger.body.data.recentPayments).toEqual([
        expect.objectContaining({ receiptNumber: school.receipt, noticeReference: school.notice.reference }),
      ]);
    }));
    for (const school of [a, b]) {
      for (const mode of [{ academicYearId: school.year.id }, { dashboard: "true" }]) {
        const report = await request(app).get("/accountant-reports/payment-history")
          .set("Authorization", school.authorization).query({ search: school.notice.reference, ...mode }).expect(200);
        expect(report.body.data).toMatchObject({
          total: 1,
          payments: [expect.objectContaining({
            receiptNumber: school.receipt, noticeReference: school.notice.reference, noticeVersion: 2,
          })],
        });
      }
    }
  });

  it("rolls back a failed purge, then deletes only the due school's notices and revisions", async () => {
    const due = new Date("2025-01-01T00:00:00.000Z");
    await fixturePrisma.school.update({ where: { id: a.school.id }, data: { isActive: false, deleteAfter: due } });
    const countA = () => Promise.all([
      fixturePrisma.feePayment.count({ where: { noticeId: a.notice.id } }),
      fixturePrisma.feeNotice.count({ where: { id: a.notice.id } }),
      fixturePrisma.feeNoticeRevision.count({ where: { id: a.revision.id } }),
    ]);
    await purgeDueSchools(new Date(due.getTime() - 1));
    expect(await countA()).toEqual([1, 1, 1]);

    // A legacy inconsistent FK blocks deletion of the student after payments
    // and notices have been deleted inside the purge transaction.
    const blocker = await fixturePrisma.feeNotice.create({
      data: {
        schoolId: b.school.id, academicYearId: b.year.id, studentId: a.student.id,
        month: "Jestha", sequence: 1, reference: "Legacy blocking notice", issuedBy: b.accountant.id, snapshot: {},
      },
    });
    await purgeDueSchools(due);
    expect(await countA()).toEqual([1, 1, 1]);

    await fixturePrisma.feeNotice.delete({ where: { id: blocker.id } });
    await purgeDueSchools(due);
    await purgeDueSchools(due);
    expect(await countA()).toEqual([0, 0, 0]);
    expect(await fixturePrisma.school.count({ where: { id: a.school.id } })).toBe(0);
    expect(await fixturePrisma.feePayment.count({ where: { noticeId: b.notice.id } })).toBe(1);
    expect(await fixturePrisma.feeNotice.count({ where: { id: b.notice.id } })).toBe(1);
    expect(await fixturePrisma.feeNoticeRevision.count({ where: { id: b.revision.id } })).toBe(1);
  });
});
