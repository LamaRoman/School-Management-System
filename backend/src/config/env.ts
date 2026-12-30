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

export function sameDatabaseTarget(left: URL, right: URL): boolean {
  return (left.searchParams.get("host") || left.hostname) === (right.searchParams.get("host") || right.hostname) &&
    (left.port || "5432") === (right.port || "5432") &&
    left.pathname === right.pathname &&
    (left.searchParams.get("schema") || "public") === (right.searchParams.get("schema") || "public");
}

const envSchema = z.object({
  DATABASE_URL: z.string().url().regex(/^postgres(?:ql)?:\/\//),
  SCHOOL_PURGE_DATABASE_URL: defaultIfEmpty(z.string().url().regex(/^postgres(?:ql)?:\/\//).optional()),
  JWT_SECRET: z.string().min(1),
  NODE_ENV: z.string().optional(),
  PORT: defaultIfEmpty(z.string().regex(/^\d+$/).default("4000").transform(Number).pipe(z.number().int().min(0).max(65535))),
  FRONTEND_URL: defaultIfEmpty(z.string().default("http://localhost:3000")),
  PUBLIC_MEDIA_BASE_URL: defaultIfEmpty(z.string().url().refine(value => {
    try {
      const url = new URL(value);
      return url.protocol === "https:" && !url.username && !url.password && !url.search && !url.hash && url.pathname === "/";
    } catch { return false; }
  }, "Use the verified HTTPS API origin only").optional()),
  RESEND_API_KEY: defaultIfEmpty(z.string().trim().min(1).optional()),
  RESEND_FROM: defaultIfEmpty(z.string().trim().min(1).optional()),
  LOG_LEVEL: defaultIfEmpty(z.enum(["trace", "debug", "info", "warn", "error", "fatal", "silent"]).default("info")),
  REFRESH_TOKEN_DAYS: defaultIfEmpty(z.string().regex(/^\d+$/).default("30").transform(Number).pipe(z.number().int().positive())),
  COOKIE_SAME_SITE: defaultIfEmpty(z.enum(["lax", "strict", "none"]).default("lax")),
  COOKIE_DOMAIN: defaultIfEmpty(z.string().optional()),
}).superRefine(({ DATABASE_URL, SCHOOL_PURGE_DATABASE_URL, NODE_ENV, JWT_SECRET, PUBLIC_MEDIA_BASE_URL }, context) => {
  const storageSettings = [process.env.AWS_S3_BUCKET, process.env.AWS_ACCESS_KEY_ID, process.env.AWS_SECRET_ACCESS_KEY];
  if (NODE_ENV === "production" && storageSettings.some(Boolean) && (!storageSettings.every(Boolean) || !PUBLIC_MEDIA_BASE_URL)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["PUBLIC_MEDIA_BASE_URL"], message: "Configure a complete isolated S3 credential set and verified HTTPS API origin for private media delivery." });
  }
  if (NODE_ENV === "production" && hasWeakJwtSecret(JWT_SECRET)) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["JWT_SECRET"],
      message: "Use a non-placeholder secret of at least 32 characters in production.",
    });
  }
  if (SCHOOL_PURGE_DATABASE_URL && URL.canParse(DATABASE_URL) && URL.canParse(SCHOOL_PURGE_DATABASE_URL) &&
      !sameDatabaseTarget(new URL(DATABASE_URL), new URL(SCHOOL_PURGE_DATABASE_URL))) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["SCHOOL_PURGE_DATABASE_URL"],
      message: "The purge and app connections must use the same database endpoint and schema.",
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
