import { randomUUID } from "node:crypto";
import request from "supertest";
import {
  app, authHeader, cleanDatabase, createTestFeeCategory, createTestUser, disconnectDatabase,
  loginAs, fixturePrisma, seedSchoolContext,
} from "../helpers";
import { todayInNepalBS } from "../../modules/fees/payments/feeReceiptDate.service";
import { cancel as cancelScheduled, purge } from "../../modules/schools/schoolDeletion.repository";
import { purgeDueSchools } from "../../modules/schools/schoolDeletion.service";
import * as uploads from "../../modules/upload/upload.service";

let superAdmin: string;
const day = 24 * 60 * 60 * 1000;

beforeAll(async () => {
  await cleanDatabase();
  const user = await createTestUser(null, "SUPER_ADMIN");
  superAdmin = authHeader((await loginAs(user.email)).token);
});

afterAll(async () => {
  await cleanDatabase();
  await disconnectDatabase();
});

it("schedules once, disables access, and deletes only the scheduled school's records when due", async () => {
  const date = todayInNepalBS();
  const school = await seedSchoolContext({ schoolCode: "DEL", yearBS: date.slice(0, 4) });
  const other = await seedSchoolContext({ schoolCode: "KEEP" });
  const accountant = await createTestUser(school.school.id, "ACCOUNTANT");
  const login = await loginAs(school.admin.email);
  const auth = authHeader((await loginAs(accountant.email)).token);
  const post = async (path: string, data: object) =>
    (await request(app).post(path).set("Authorization", auth).send(data).expect(201)).body.data;
  const tuition = await createTestFeeCategory(school.school.id);
  await fixturePrisma.feeStructure.create({ data: {
    gradeId: school.grade.id, academicYearId: school.year.id, feeCategoryId: tuition.id, amount: 100,
  } });
  const receipt = await post("/fees/payments/bulk", {
    studentId: school.student.id, academicYearId: school.year.id, paymentDate: date, paymentMethod: "BANK",
    items: [{ feeCategoryId: tuition.id, amount: 100, paidMonth: "Baisakh" }],
  });
  await post("/accounting/bank-reconciliation", {
    feeReceiptNumber: receipt.receiptNumber, statementDate: date, statementReference: "Demo deposit", amount: "100",
  });
  const group = await post("/inventory/groups", { name: "Demo group" });
  const category = await post("/inventory/categories", { groupId: group.id, name: "Demo category" });
  const item = await post("/inventory/items", { categoryId: category.id, name: "Notebook", code: "NOTE", unit: "piece" });
  const supplier = await post("/accounting/ledgers", { name: "Demo supplier", code: "2101", group: "CURRENT_LIABILITIES" });
  const purchase = await post("/inventory/documents", {
    kind: "PURCHASE", partyLedgerId: supplier.id, postingDate: date, narration: "Demo purchase", requestKey: randomUUID(),
    lines: [{ itemId: item.id, quantity: "2", unitPrice: "50" }],
  });
  await post("/inventory/documents", {
    kind: "DEBIT_NOTE", originalId: purchase.id, postingDate: date, narration: "Demo return", requestKey: randomUUID(),
    lines: [{ originalLineId: purchase.lines[0].id, quantity: "1" }],
  });
  await fixturePrisma.loginAttempt.create({ data: { email: school.admin.email, attempts: 1 } });
  await fixturePrisma.tokenBlocklist.create({ data: { userId: school.admin.id, jti: randomUUID(), expiresAt: new Date(Date.now() + day) } });

  const schoolPath = `/super-admin/schools/${school.school.id}`;
  const del = (authorization: string) => request(app).delete(schoolPath).set("Authorization", authorization);
  await del(authHeader(login.token)).send({ confirm: "delete school" }).expect(403);
  await del(superAdmin).expect(400);
  await del(superAdmin).send({ confirm: "delete" }).expect(400);

  const earliest = Date.now() + 14 * day;
  const scheduled = (await del(superAdmin).send({ confirm: "delete school" }).expect(202)).body.data;
  const deadline = new Date(scheduled.deleteAfter);
  expect(deadline.getTime()).toBeGreaterThanOrEqual(earliest);
  expect(deadline.getTime()).toBeLessThanOrEqual(Date.now() + 14 * day);
  const retry = (await del(superAdmin).send({ confirm: "delete school" }).expect(202)).body.data;
  expect(retry.deleteAfter).toBe(scheduled.deleteAfter);

  await request(app).put(schoolPath).set("Authorization", superAdmin).send({ isActive: true }).expect(400);
  await request(app).patch(`${schoolPath}/access`).set("Authorization", superAdmin).send({ isActive: true }).expect(409);
  await request(app).post(`${schoolPath}/admins`).set("Authorization", superAdmin)
    .send({ email: "late@demo.test", password: "Test@123" }).expect(404);
  await request(app).get("/auth/me").set("Authorization", authHeader(login.token)).expect(401);
  await request(app).post("/auth/refresh").send({ refreshToken: login.refreshToken }).expect(401);
  await request(app).post("/auth/login").send({ email: school.admin.email, password: school.adminPassword }).expect(401);
  expect(await fixturePrisma.refreshToken.count({ where: { user: { schoolId: school.school.id } } })).toBe(0);

  const storage = jest.spyOn(uploads, "purgeSchoolUploads").mockResolvedValue();
  try {
    await purgeDueSchools(new Date(deadline.getTime() - 1));
    expect(storage).not.toHaveBeenCalled();
    expect(await fixturePrisma.feePayment.count({ where: { academicYearId: school.year.id } })).toBe(1);
    storage.mockRejectedValueOnce(new Error("Demo storage unavailable"));
    await purgeDueSchools(deadline);
    expect(await fixturePrisma.school.count({ where: { id: school.school.id } })).toBe(1);

    await purgeDueSchools(deadline);
    expect(storage).toHaveBeenLastCalledWith(school.school.id, false);
    expect(await fixturePrisma.school.count({ where: { id: school.school.id } })).toBe(0);
    expect(await fixturePrisma.user.count({ where: { schoolId: school.school.id } })).toBe(0);
    expect(await fixturePrisma.student.count({ where: { id: school.student.id } })).toBe(0);
    expect(await fixturePrisma.feePayment.count({ where: { academicYearId: school.year.id } })).toBe(0);
    expect(await fixturePrisma.accountingJournal.count({ where: { schoolId: school.school.id } })).toBe(0);
    expect(await fixturePrisma.stockItem.count({ where: { schoolId: school.school.id } })).toBe(0);
    expect(await fixturePrisma.tokenBlocklist.count({ where: { userId: school.admin.id } })).toBe(0);
    expect(await fixturePrisma.loginAttempt.count({ where: { email: school.admin.email } })).toBe(0);
    expect(await fixturePrisma.student.count({ where: { id: other.student.id } })).toBe(1);
    await loginAs(other.admin.email);
  } finally {
    storage.mockRestore();
  }
});

it("does not schedule previously inactive schools automatically", async () => {
  const legacy = await seedSchoolContext({ schoolCode: "OLD" });
  await fixturePrisma.school.update({ where: { id: legacy.school.id }, data: { isActive: false } });
  await purgeDueSchools(new Date(Date.now() + 30 * day));
  expect(await fixturePrisma.school.findUnique({ where: { id: legacy.school.id } })).toMatchObject({
    isActive: false, deleteAfter: null,
  });
});

it("suspends and restores school access while preserving records and individual account status", async () => {
  const { school, admin, adminPassword, student } = await seedSchoolContext({ schoolCode: "PAUSE" });
  const disabledUser = await createTestUser(school.id, "ACCOUNTANT", { isActive: false });
  const login = await loginAs(admin.email, adminPassword);
  const accessPath = `/super-admin/schools/${school.id}/access`;
  const changeAccess = (isActive: boolean) =>
    request(app).patch(accessPath).set("Authorization", superAdmin).send({ isActive });

  await request(app).patch(accessPath).set("Authorization", authHeader(login.token))
    .send({ isActive: false }).expect(403);
  await request(app).patch(accessPath).set("Authorization", superAdmin)
    .send({ isActive: "false" }).expect(400);
  const suspended = await changeAccess(false).expect(200);
  expect(suspended.body.data).toEqual({ isActive: false, deleteAfter: null });
  await request(app).get("/auth/me").set("Authorization", authHeader(login.token)).expect(401);
  await request(app).post("/auth/login").send({ email: admin.email, password: adminPassword }).expect(401);
  expect(await fixturePrisma.refreshToken.count({ where: { userId: admin.id } })).toBe(0);
  expect(await fixturePrisma.student.count({ where: { id: student.id } })).toBe(1);

  await changeAccess(false).expect(200);
  expect(await fixturePrisma.user.findUnique({ where: { id: admin.id } })).toMatchObject({
    isActive: true, sessionVersion: 1,
  });
  const reactivated = await changeAccess(true).expect(200);
  expect(reactivated.body.data).toEqual({ isActive: true, deleteAfter: null });
  await request(app).get("/auth/me").set("Authorization", authHeader(login.token)).expect(401);
  await request(app).post("/auth/refresh").send({ refreshToken: login.refreshToken }).expect(401);
  await loginAs(admin.email, adminPassword);
  await request(app).post("/auth/login").send({ email: disabledUser.email, password: "Test@123" }).expect(401);
  expect(await fixturePrisma.user.findUnique({ where: { id: disabledUser.id } })).toMatchObject({ isActive: false });
});

it("withdraws within the deadline, preserves active/disabled users and rejects stale purge", async () => {
  const {school, admin, adminPassword, student} = await seedSchoolContext({schoolCode:"UNDO"});
  const inactive = await createTestUser(school.id,"ACCOUNTANT",{isActive:false});
  const login = await loginAs(admin.email, adminPassword);
  const path = `/super-admin/schools/${school.id}`;
  const scheduled = await request(app).delete(path).set("Authorization",superAdmin).send({confirm:"delete school"}).expect(202);
  const other = await seedSchoolContext({schoolCode:"OTHER"});
  const otherLogin = await loginAs(other.admin.email,other.adminPassword);
  await request(app).post(path+"/deletion/cancel").set("Authorization",authHeader(otherLogin.token)).send({confirm:"cancel deletion"}).expect(403);
  await request(app).delete(path+"/deletion/now").set("Authorization",authHeader(otherLogin.token)).send({confirm:"delete now"}).expect(403);
  const deadline = new Date(scheduled.body.data.deleteAfter);
  await expect(cancelScheduled(school.id,()=>deadline)).rejects.toThrow("Deletion cannot be withdrawn");
  await request(app).post(path+"/deletion/cancel").set("Authorization",authHeader(login.token)).send({confirm:"cancel deletion"}).expect(401);
  await request(app).post(path+"/deletion/cancel").set("Authorization",superAdmin).send({confirm:"wrong"}).expect(400);
  expect(await fixturePrisma.user.findUnique({where:{id:admin.id}})).toMatchObject({isActive:true});
  expect(await fixturePrisma.user.findUnique({where:{id:inactive.id}})).toMatchObject({isActive:false});
  const cancelled = await request(app).post(path+"/deletion/cancel").set("Authorization",superAdmin).send({confirm:"cancel deletion"}).expect(200);
  expect(cancelled.body.data).toEqual({isActive:false,deleteAfter:null});
  const storage=jest.spyOn(uploads,"purgeSchoolUploads").mockResolvedValue();
  try {
    await expect(purge(school.id,deadline,uploads.purgeSchoolUploads)).resolves.toBe(false);
    await purgeDueSchools(deadline);
    expect(storage).not.toHaveBeenCalled();
    expect(await fixturePrisma.student.count({where:{id:student.id}})).toBe(1);
  } finally {storage.mockRestore()}
  await request(app).patch(path+"/access").set("Authorization",superAdmin).send({isActive:true}).expect(200);
  await loginAs(admin.email,adminPassword);
  expect(await fixturePrisma.user.findUnique({where:{id:inactive.id}})).toMatchObject({isActive:false});
});

it("delete now requires a scheduled deletion and exact confirmation; deletes only target",async()=>{
  const {school,student}=await seedSchoolContext({schoolCode:"NOW"});
  const other=await seedSchoolContext({schoolCode:"KEEP2"});
  const path=`/super-admin/schools/${school.id}`;
  const requestDelete=(confirm:string)=>request(app).delete(path+"/deletion/now").set("Authorization",superAdmin).send({confirm});
  await requestDelete("delete now").expect(409);
  await request(app).delete(path).set("Authorization",superAdmin).send({confirm:"delete school"}).expect(202);
  await requestDelete("delete school").expect(400);
  const storage=jest.spyOn(uploads,"purgeSchoolUploads").mockResolvedValue();
  try {
    const result=await requestDelete("delete now").expect(200);
    expect(result.body.data.deleted).toBe(true);
    expect(storage).toHaveBeenCalledTimes(1);
    expect(storage).toHaveBeenCalledWith(school.id,false);
    expect(await fixturePrisma.student.count({where:{id:student.id}})).toBe(0);
    expect(await fixturePrisma.student.count({where:{id:other.student.id}})).toBe(1);
  } finally{storage.mockRestore()}
});

it("a failed immediate cleanup remains due and cannot be withdrawn",async()=>{
  const {school,student}=await seedSchoolContext({schoolCode:"RETRY"});
  const path=`/super-admin/schools/${school.id}`;
  await request(app).delete(path).set("Authorization",superAdmin).send({confirm:"delete school"}).expect(202);
  const storage=jest.spyOn(uploads,"purgeSchoolUploads").mockRejectedValueOnce(new Error("Synthetic storage failure")).mockResolvedValue();
  try {
    await request(app).delete(path+"/deletion/now").set("Authorization",superAdmin).send({confirm:"delete now"}).expect(409);
    expect(await fixturePrisma.student.count({where:{id:student.id}})).toBe(1);
    await request(app).post(path+"/deletion/cancel").set("Authorization",superAdmin).send({confirm:"cancel deletion"}).expect(409);
    await purgeDueSchools();
    expect(await fixturePrisma.school.count({where:{id:school.id}})).toBe(0);
  } finally{storage.mockRestore()}
});
