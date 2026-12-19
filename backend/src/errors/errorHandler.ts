import { env } from "../config/env";
import { AuthenticationError } from "./AuthenticationError";
import { AccountLockedError } from "../modules/auth/auth.errors";
import { BusinessRuleError } from "./BusinessRuleError";
import { ConflictError } from "./ConflictError";
import { ForbiddenError } from "./ForbiddenError";
import { NotFoundError } from "./NotFoundError";
import { Request, Response, NextFunction } from "express";
import { ZodError } from "zod";
import { Prisma } from "@prisma/client";
import logger from "../utils/logger";
import { requestLogPath } from "../utils/requestLogPath";

export class AppError extends Error {
  statusCode: number;
  constructor(message: string, statusCode: number = 400) {
    super(message);
    this.statusCode = statusCode;
    this.name = "AppError";
  }
}

export function errorHandler(err: Error, req: Request, res: Response, _next: NextFunction) {
  // Zod validation errors
  if (err instanceof ZodError) {
    return res.status(400).json({
      error: "Validation Error",
      details: err.errors.map((e) => ({
        field: e.path.join("."),
        message: e.message,
      })),
    });
  }

  if (err instanceof BusinessRuleError) {
    return res.status(400).json({ error: err.message });
  }

  if (err instanceof ConflictError) {
    return res.status(409).json({ error: err.message });
  }

  if (err instanceof AuthenticationError) {
    return res.status(401).json({ error: err.message });
  }

  if (err instanceof AccountLockedError) {
    return res.status(429).json({ error: err.message });
  }

  if (err instanceof ForbiddenError) {
    return res.status(403).json({ error: err.message });
  }

  if (err instanceof NotFoundError) {
    return res.status(404).json({ error: err.message });
  }

  if (err instanceof AppError && err.statusCode < 500) {
    return res.status(err.statusCode).json({ error: err.message });
  }

  // Prisma errors
  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    if (err.code === "P2002") {
      return res.status(409).json({ error: "A record with this data already exists." });
    }
    if (err.code === "P2003") {
      return res.status(400).json({ error: "Referenced record not found. A related entity may have been deleted." });
    }
    if (err.code === "P2025") {
      return res.status(404).json({ error: "Record not found." });
    }
  }

  const statusCode = err instanceof AppError ? err.statusCode : 500;
  logger.error(
    { err, method: req.method, url: requestLogPath(req.originalUrl), statusCode },
    `${err.name}: ${err.message}`
  );

  if (err instanceof AppError) {
    return res.status(statusCode).json({ error: err.message });
  }

  if (err instanceof Prisma.PrismaClientUnknownRequestError) {
    return res.status(500).json({ error: "A database error occurred. Check that all migrations have been applied." });
  }

  // Fallback
  return res.status(500).json({
    error: env.NODE_ENV === "development" ? err.message : "Internal server error",
  });
}
