import dotenv from "dotenv";
import { z } from "zod";

// Load the local .env before any module reads configuration. Values injected by
// the deployment environment or the test runner take precedence.
dotenv.config();

const knownJwtPlaceholders = new Set([
  "your-super-secret-jwt-key-change-in-production",
  "changeme",
  "secret",
  "jwt-secret",
]);

function hasWeakJwtSecret(secret: string) {
  return knownJwtPlaceholders.has(secret) || secret.length < 32;
}

function defaultIfEmpty<T extends z.ZodTypeAny>(schema: T) {
  return z.preprocess(value => value === "" ? undefined : value, schema);
}

const envSchema = z.object({
  DATABASE_URL: z.string().url().regex(/^postgres(?:ql)?:\/\//),
  JWT_SECRET: z.string().min(1),
  NODE_ENV: z.string().optional(),
  PORT: defaultIfEmpty(z.string().regex(/^\d+$/).default("4000").transform(Number).pipe(z.number().int().min(0).max(65535))),
  FRONTEND_URL: defaultIfEmpty(z.string().default("http://localhost:3000")),
  LOG_LEVEL: defaultIfEmpty(z.enum(["trace", "debug", "info", "warn", "error", "fatal", "silent"]).default("info")),
  REFRESH_TOKEN_DAYS: defaultIfEmpty(z.string().regex(/^\d+$/).default("30").transform(Number).pipe(z.number().int().positive())),
  COOKIE_SAME_SITE: defaultIfEmpty(z.enum(["lax", "strict", "none"]).default("lax")),
  COOKIE_DOMAIN: defaultIfEmpty(z.string().optional()),
}).superRefine(({ NODE_ENV, JWT_SECRET }, context) => {
  if (NODE_ENV === "production" && hasWeakJwtSecret(JWT_SECRET)) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["JWT_SECRET"],
      message: "Use a non-placeholder secret of at least 32 characters in production.",
    });
  }
});

const result = envSchema.safeParse(process.env);
if (result.success === false) {
  const invalidKeys = [...new Set(result.error.issues.map(issue => issue.path.join(".")))];
  throw new Error(`Invalid backend environment variables: ${invalidKeys.join(", ")}`);
}

export const env = result.data;
export const hasWeakDevelopmentJwtSecret = hasWeakJwtSecret(env.JWT_SECRET);
