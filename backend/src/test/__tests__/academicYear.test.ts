import request from "supertest";
import {
  app, authHeader, cleanDatabase, createTestSchool, createTestUser, disconnectDatabase, loginAs,
} from "../helpers";

let admin: string;
let otherAdmin: string;

beforeAll(async () => {
  await cleanDatabase();
  const school = await createTestSchool({ code: "AYA" });
  const other = await createTestSchool({ code: "AYB" });
  const first = await createTestUser(school.id, "ADMIN");
  const second = await createTestUser(other.id, "ADMIN");
  admin = authHeader((await loginAs(first.email)).token);
  otherAdmin = authHeader((await loginAs(second.email)).token);
});

afterAll(async () => {
  await cleanDatabase();
  await disconnectDatabase();
});

const years = "/academic-years";
const createYear = (auth: string, yearBS: string, isActive: boolean) =>
  request(app).post(years).set("Authorization", auth).send({ yearBS, isActive });
const updateYear = (auth: string, id: string, data: object) =>
  request(app).put(`${years}/${id}`).set("Authorization", auth).send(data);
const activeYear = async (auth: string) =>
  (await request(app).get(`${years}/active`).set("Authorization", auth).expect(200)).body.data;

it("preserves the active year when creating or updating an active year fails", async () => {
  const current = (await createYear(admin, "2083", true).expect(201)).body.data;
  const upcoming = (await createYear(admin, "2084", false).expect(201)).body.data;

  await createYear(admin, "2083", true).expect(409);
  expect((await activeYear(admin)).id).toBe(current.id);

  await updateYear(admin, upcoming.id, { yearBS: "2083", isActive: true }).expect(409);
  expect((await activeYear(admin)).id).toBe(current.id);

  const promoted = (await updateYear(admin, upcoming.id, { isActive: true }).expect(200)).body.data;
  expect(promoted).toMatchObject({ id: upcoming.id, yearBS: "2084", isActive: true });
  expect((await activeYear(admin)).id).toBe(upcoming.id);
});

it("keeps one active year for concurrent requests, even in a school with no years yet", async () => {
  const firstSchool = (await createYear(admin, "2085", true).expect(201)).body.data;
  expect(await activeYear(otherAdmin)).toBeNull();

  const [first, second] = await Promise.all([
    createYear(otherAdmin, "2083", true).expect(201),
    createYear(otherAdmin, "2084", true).expect(201),
  ]);
  const list = (await request(app).get(years).set("Authorization", otherAdmin).expect(200)).body.data;
  expect(list).toHaveLength(2);
  const active = list.filter((year: { isActive: boolean }) => year.isActive);
  expect(active).toHaveLength(1);
  expect([first.body.data.id, second.body.data.id]).toContain(active[0].id);
  expect((await activeYear(otherAdmin)).id).toBe(active[0].id);
  expect((await activeYear(admin)).id).toBe(firstSchool.id);
});
