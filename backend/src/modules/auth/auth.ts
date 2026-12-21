import type { Request, Response, NextFunction } from "express";
import type { UserRole } from "@prisma/client";
import { AuthenticationError } from "../../errors/AuthenticationError";
import { ForbiddenError } from "../../errors/ForbiddenError";
import { apiLimiter } from "../../middleware/rateLimit";
import { authenticateAccessToken, type AuthPayload } from "./auth.service";

export { cleanupExpiredAuthRecords, isRetiredLoginRole } from "./auth.service";
export type { AuthPayload } from "./auth.service";

declare global {
  namespace Express {
    interface Request {
      user?: AuthPayload;
      schoolId?: string;
    }
  }
}

export async function authenticate(req: Request, res: Response, next: NextFunction) {
  // Prefer the browser cookie when it and a mobile/API Bearer header are both present.
  const header = req.headers.authorization;
  const token = req.cookies?.zs_access_token || (header?.startsWith("Bearer ") ? header.split(" ")[1] : undefined);

  let user: AuthPayload;
  try {
    if (!token) throw new AuthenticationError("Authentication required");
    user = await authenticateAccessToken(token);
  } catch (error) {
    if (!(error instanceof AuthenticationError)) throw error;
    await apiLimiter(req, res, (limitError) => next(limitError ?? error));
    return;
  }

  req.user = user;
  if (user.schoolId) req.schoolId = user.schoolId;
  await apiLimiter(req, res, next);
}

export function authorize(...roles: UserRole[]) {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!req.user) throw new AuthenticationError("Authentication required");
    if (!roles.includes(req.user.role)) {
      throw new ForbiddenError("You do not have permission to perform this action");
    }
    next();
  };
}

export function getSchoolId(req: Request): string {
  if (!req.schoolId) throw new ForbiddenError("School context required");
  return req.schoolId;
}
