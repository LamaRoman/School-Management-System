import request from "supertest";
import app from "../../app";
import { env } from "../../config/env";
import { AuthenticationError } from "../../errors/AuthenticationError";
import { authenticateAccessToken } from "../../modules/auth/auth.service";

jest.mock("../../modules/auth/auth.service", () => ({
  ...jest.requireActual("../../modules/auth/auth.service"),
  authenticateAccessToken: jest.fn(),
  getProfile: jest.fn(async (userId: string) => ({ id: userId })),
  logout: jest.fn(),
}));

const verifyToken = jest.mocked(authenticateAccessToken);
const originalNodeEnv = env.NODE_ENV;

beforeAll(() => {
  env.NODE_ENV = "development";
  verifyToken.mockImplementation(async (token) => {
    if (token !== "teacher-a" && token !== "teacher-b") {
      throw new AuthenticationError("Invalid or expired token");
    }
    return { userId: token, email: `${token}@example.com`, role: "TEACHER", schoolId: "school", emailVerified: true };
  });
});

afterAll(() => {
  env.NODE_ENV = originalNodeEnv;
});

it("shares the API budget across routes for one account and isolates accounts on the same IP", async () => {
  const first = await request(app).get("/auth/me").set("Authorization", "Bearer teacher-a").expect(200);
  expect(first.headers["ratelimit-limit"]).toBe("500");
  expect(first.headers["ratelimit-remaining"]).toBe("499");

  const second = await request(app).post("/auth/logout").set("Authorization", "Bearer teacher-a").expect(200);
  expect(second.headers["ratelimit-remaining"]).toBe("498");

  const other = await request(app).get("/auth/me").set("Authorization", "Bearer teacher-b").expect(200);
  expect(other.headers["ratelimit-remaining"]).toBe("499");
});

it("shares an IP budget between anonymous requests and rejected credentials", async () => {
  const refresh = await request(app).post("/auth/refresh").expect(401);
  expect(refresh.headers["ratelimit-remaining"]).toBe("499");

  const rejected = await request(app).get("/auth/me").set("Authorization", "Bearer invalid").expect(401);
  expect(rejected.headers["ratelimit-remaining"]).toBe("498");
});

it("limits password changes per account", async () => {
  for (let attempt = 0; attempt < 5; attempt++) {
    await request(app).post("/auth/change-password").set("Authorization", "Bearer teacher-a").send({}).expect(400);
  }

  await request(app).post("/auth/change-password").set("Authorization", "Bearer teacher-a").send({}).expect(429);
  await request(app).post("/auth/change-password").set("Authorization", "Bearer teacher-b").send({}).expect(400);
});
