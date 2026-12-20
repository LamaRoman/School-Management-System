import { DeleteObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import request from "supertest";
import {
  app, authHeader, cleanDatabase, createTestUser, disconnectDatabase, loginAs, fixturePrisma, seedSchoolContext,
} from "../helpers";

const bucket = "disposable-logo-bucket";
const origin = `https://${bucket}.s3.ap-south-1.amazonaws.com/`;
let superAdmin: string;

beforeAll(async () => {
  jest.replaceProperty(process, "env", {
    ...process.env, AWS_S3_BUCKET: bucket, AWS_S3_REGION: "ap-south-1",
    AWS_ACCESS_KEY_ID: "example-key", AWS_SECRET_ACCESS_KEY: "example-secret",
  });
  await cleanDatabase();
  const user = await createTestUser(null, "SUPER_ADMIN");
  superAdmin = authHeader((await loginAs(user.email)).token);
});

afterEach(() => {
  jest.spyOn(S3Client.prototype, "send").mockRestore();
});

afterAll(async () => {
  await cleanDatabase();
  await disconnectDatabase();
  jest.restoreAllMocks();
});

async function demoSchool() {
  const school = await seedSchoolContext();
  const id = school.school.id;
  const oldKey = `logos/${id}/logo.png`;
  await fixturePrisma.school.update({ where: { id }, data: { logo: origin + oldKey } });
  const currentLogo = async () => (await fixturePrisma.school.findUniqueOrThrow({ where: { id } })).logo;
  return { ...school, id, oldKey, currentLogo };
}

const sendLogo = (authorization: string, path: string) => request(app).post(path)
  .set("Authorization", authorization).attach("logo", Buffer.from("demo logo bytes"), "logo.png");

it.each(["school admin", "super admin"] as const)("preserves the old logo if upload fails for a %s", async role => {
  const school = await demoSchool();
  const isSuperAdmin = role === "super admin";
  const authorization = isSuperAdmin ? superAdmin : authHeader((await loginAs(school.admin.email)).token);
  const path = isSuperAdmin ? `/super-admin/schools/${school.id}/logo` : "/school/logo";
  const send = jest.spyOn(S3Client.prototype, "send").mockImplementationOnce(async () => {
    throw new Error("Demo upload failure");
  });

  await sendLogo(authorization, path).expect(500);
  expect(await school.currentLogo()).toBe(origin + school.oldKey);
  expect(send).toHaveBeenCalledTimes(1);
  expect(send.mock.calls[0][0]).toBeInstanceOf(PutObjectCommand);
});

it("stores the same file type at a fresh address before deleting the old logo", async () => {
  const school = await demoSchool();
  const objects = new Set([school.oldKey]);
  const send = jest.spyOn(S3Client.prototype, "send").mockImplementation(async (command: unknown) => {
    if (command instanceof PutObjectCommand) {
      expect(await school.currentLogo()).toBe(origin + school.oldKey);
      expect(objects.has(school.oldKey)).toBe(true);
      expect(command.input.Key).not.toBe(school.oldKey);
      objects.add(command.input.Key!);
      return {};
    }
    if (command instanceof DeleteObjectCommand) {
      expect(await school.currentLogo()).not.toBe(origin + command.input.Key);
      objects.delete(command.input.Key!);
      return {};
    }
    throw new Error("Unexpected storage command");
  });

  const result = (await sendLogo(superAdmin, `/super-admin/schools/${school.id}/logo`).expect(200)).body.data;
  expect(result).toMatchObject({ logo: await school.currentLogo(), storageType: "s3" });
  expect(objects).toEqual(new Set([result.logo.slice(origin.length)]));
  expect(send.mock.calls.map(([command]) => (command as unknown as object).constructor)).toEqual([PutObjectCommand, DeleteObjectCommand]);
});

it("cleans up an unpublished upload when a concurrent change prevents it from being saved", async () => {
  const school = await demoSchool();
  const current = origin + `logos/${school.id}/concurrent.png`;
  let candidate: string | undefined;
  const send = jest.spyOn(S3Client.prototype, "send").mockImplementation(async (command: unknown) => {
    if (command instanceof PutObjectCommand) {
      candidate = command.input.Key;
      await fixturePrisma.school.update({ where: { id: school.id }, data: { logo: current } });
      return {};
    }
    return {};
  });

  await sendLogo(superAdmin, `/super-admin/schools/${school.id}/logo`).expect(409);
  expect(await school.currentLogo()).toBe(current);
  const deletions = send.mock.calls.map(([command]) => command as unknown)
    .filter((command): command is DeleteObjectCommand => command instanceof DeleteObjectCommand);
  expect(deletions.map(command => command.input.Key)).toEqual([candidate]);
});
