import { DeleteObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import request from "supertest";
import sharp from "sharp";
import {
  app, authHeader, cleanDatabase, createTestUser, disconnectDatabase, loginAs, fixturePrisma, seedSchoolContext,
} from "../helpers";

const bucket = "disposable-logo-bucket";
const origin = `https://${bucket}.s3.ap-south-1.amazonaws.com/`;
let superAdmin: string;
let logo: Buffer;

beforeAll(async () => {
  jest.replaceProperty(process, "env", {
    ...process.env, AWS_S3_BUCKET: bucket, AWS_S3_REGION: "ap-south-1",
    AWS_ACCESS_KEY_ID: "example-key", AWS_SECRET_ACCESS_KEY: "example-secret",
  });
  await cleanDatabase();
  const user = await createTestUser(null, "SUPER_ADMIN");
  superAdmin = authHeader((await loginAs(user.email)).token);
  logo = await sharp({ create: { width: 8, height: 8, channels: 4, background: "blue" } }).png().toBuffer();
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

const sendLogo = (authorization: string, path: string, bytes = logo) => request(app).post(path)
  .set("Authorization", authorization).attach("logo", bytes, "logo.png");

it.each(["school admin", "super admin"] as const)("rejects invalid logo bytes uploaded by a %s", async role => {
  const school = await demoSchool();
  const isSuperAdmin = role === "super admin";
  const authorization = isSuperAdmin ? superAdmin : authHeader((await loginAs(school.admin.email)).token);
  const path = isSuperAdmin ? `/super-admin/schools/${school.id}/logo` : "/school/logo";
  const send = jest.spyOn(S3Client.prototype, "send").mockImplementation(async () => ({}));

  await sendLogo(authorization, path, Buffer.from("not an image"))
    .expect(400, { error: "Upload a valid image in a supported format." });
  expect(await school.currentLogo()).toBe(origin + school.oldKey);
  expect(send).not.toHaveBeenCalled();
});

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
      expect(command.input.Body).toEqual(logo);
      expect(command.input.ContentType).toBe("image/png");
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
  expect(result).toMatchObject({ logo: "data:image/png;base64," + logo.toString("base64"), storageType: "s3" });
  expect(objects).toEqual(new Set([(await school.currentLogo())!.slice(origin.length)]));
  expect(send.mock.calls.map(([command]) => (command as unknown as object).constructor)).toEqual([PutObjectCommand, DeleteObjectCommand]);
});

it("accepts an SVG logo and stores the rendered PNG", async () => {
  const school = await demoSchool();
  const logoSvg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8" fill="blue"/></svg>');
  const send = jest.spyOn(S3Client.prototype, "send").mockImplementation(async command => {
    if (command instanceof PutObjectCommand) {
      expect(command.input.ContentType).toBe("image/png");
      expect(await sharp(command.input.Body as Buffer).metadata()).toMatchObject({ format: "png", width: 8, height: 8 });
    }
    return {};
  });

  await request(app).post(`/super-admin/schools/${school.id}/logo`).set("Authorization", superAdmin)
    .attach("logo", logoSvg, "logo.svg").expect(200);
  expect(send.mock.calls[0][0]).toBeInstanceOf(PutObjectCommand);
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
