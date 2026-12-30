import rateLimit, { ipKeyGenerator } from "express-rate-limit";
import { env } from "../config/env";

const skipInTest = () => env.NODE_ENV === "test";
const windowMs = 15 * 60 * 1000;

export const loginLimiter = rateLimit({
  windowMs,
  max: 100,
  message: { error: "Too many login attempts. Please try again in 15 minutes." },
  standardHeaders: true,
  legacyHeaders: false,
  skip: skipInTest,
  skipSuccessfulRequests: true,
});

// Runs after authentication and before the controller's bcrypt work.
export const passwordLimiter = rateLimit({
  windowMs,
  max: 5,
  message: { error: "Too many password change attempts. Please try again later." },
  standardHeaders: true,
  legacyHeaders: false,
  skip: skipInTest,
  keyGenerator: (req) => req.user!.userId,
});

export const staffEmailLimiter = rateLimit({
  windowMs,
  max: 20,
  message: { error: "Too many email requests. Please try again later." },
  standardHeaders: true,
  legacyHeaders: false,
  skip: skipInTest,
});

export const apiLimiter = rateLimit({
  windowMs,
  max: 500,
  message: { error: "Too many requests. Please slow down." },
  standardHeaders: true,
  legacyHeaders: false,
  skip: skipInTest,
  keyGenerator: (req) => req.user
    ? `user:${req.user.userId}`
    : `ip:${ipKeyGenerator(req.ip)}`,
});

// A school website's server can make requests on behalf of many visitors.
export const publicLimiter = rateLimit({
  windowMs,
  max: 5_000,
  message: { error: "Too many requests. Please slow down." },
  standardHeaders: true,
  legacyHeaders: false,
  skip: skipInTest,
});
