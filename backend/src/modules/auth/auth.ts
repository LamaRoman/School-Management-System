import { Request, Response, NextFunction } from "express";
import jwt from "jsonwebtoken";
import { UserRole } from "@prisma/client";
import { AppError } from "../../errors/errorHandler";
import prisma from "../../utils/prisma";

export function isRetiredLoginRole(role: UserRole): boolean {
  return role === "STUDENT" || role === "PARENT";
}

export interface AuthPayload {
  userId: string;
  email: string;
  role: UserRole;
  schoolId: string | null;
  jti?: string;
  sessionVersion?: number;
  exp?: number; // JWT standard expiry (epoch seconds)
  iat?: number; // JWT standard issued-at (epoch seconds)
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthPayload;
      schoolId?: string;
    }
  }
}

// ─── Periodic cleanup ────────────────────────────────────
export async function cleanupExpiredAuthRecords(): Promise<void> {
  const now = new Date();
  await prisma.tokenBlocklist.deleteMany({ where: { expiresAt: { lt: now } } });
  await prisma.refreshToken.deleteMany({ where: { expiresAt: { lt: now } } });
  // Rotated tokens are only kept for the refresh grace window (REFRESH_GRACE_MS in
  // auth.routes.ts); 5 minutes is comfortably past it.
  await prisma.refreshToken.deleteMany({ where: { rotatedAt: { lt: new Date(Date.now() - 5 * 60 * 1000) } } });
  const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000);
  await prisma.loginAttempt.deleteMany({ where: { updatedAt: { lt: oneHourAgo } } });
}

// ─── Middleware ──────────────────────────────────────────

export async function authenticate(req: Request, _res: Response, next: NextFunction) {
  // Dual-auth: accept HttpOnly cookie (web) OR Bearer header (mobile / API).
  // Cookie takes precedence when both are present.
  let token: string | undefined;

  const cookieToken = (req as any).cookies?.zs_access_token;
  if (cookieToken) {
    token = cookieToken;
  } else {
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith("Bearer ")) {
      token = authHeader.split(" ")[1];
    }
  }

  if (!token) {
    throw new AppError("Authentication required", 401);
  }

  let payload: AuthPayload;
  try {
    payload = jwt.verify(token, process.env.JWT_SECRET!, {
      algorithms: ["HS256"],
    }) as AuthPayload;
  } catch {
    throw new AppError("Invalid or expired token", 401);
  }

  // Read the account on every request so revocation and permission changes
  // apply across all server processes as soon as the database update commits.
  const account = await prisma.user.findUnique({
    where: { id: payload.userId, OR: [{ schoolId: null }, { school: { isActive: true } }] },
    select: { isActive: true, role: true, schoolId: true, email: true, sessionVersion: true },
  });
  if (!account?.isActive || isRetiredLoginRole(account.role)) {
    throw new AppError("Account has been deactivated", 401);
  }
  if (
    (payload.sessionVersion ?? 0) !== account.sessionVersion ||
    payload.role !== account.role ||
    payload.schoolId !== account.schoolId
  ) {
    throw new AppError("Session is no longer valid", 401);
  }

  // Honor revocations recorded before versioned access tokens were introduced.
  if (payload.sessionVersion === undefined && payload.jti) {
    const blocked = await prisma.tokenBlocklist.findUnique({ where: { jti: payload.jti } });
    if (blocked) throw new AppError("Token has been revoked", 401);
  }

  req.user = { ...payload, email: account.email, sessionVersion: account.sessionVersion };
  if (account.schoolId) req.schoolId = account.schoolId;

  next();
}

export function authorize(...roles: UserRole[]) {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!req.user) {
      throw new AppError("Authentication required", 401);
    }
    if (!roles.includes(req.user.role)) {
      throw new AppError("You do not have permission to perform this action", 403);
    }
    next();
  };
}

export function getSchoolId(req: Request): string {
  if (!req.schoolId) {
    throw new AppError("School context required", 403);
  }
  return req.schoolId;
}
