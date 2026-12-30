import type { Request, Response, NextFunction } from "express";
import type { UserRole } from "@prisma/client";
import { AuthenticationError } from "../../errors/AuthenticationError";
import { ForbiddenError } from "../../errors/ForbiddenError";
import { apiLimiter } from "../../middleware/rateLimit";
import { authenticateAccessToken, type AuthPayload } from "./auth.service";
import { isStaffRole } from "./staffEmailActions";
import { checkSubscriptionAccess } from "../subscriptions/subscription.policy";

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

async function authenticateSession(req: Request, res: Response, next: NextFunction, allowUnverifiedStaff: boolean) {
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
  await apiLimiter(req, res, error => {
    if (error) return next(error);
    if (!allowUnverifiedStaff && isStaffRole(user.role) && !user.emailVerified) {
      return next(new ForbiddenError("Activate your email to use your staff dashboard."));
    }
    if (user.role === "PARENT") {
      const route = req.baseUrl + req.path;
      if (!/^\/auth\/(me|logout|change-password)$/.test(route) && route !== "/school/subscription" && !/^\/parent-portal\/family(?:\/|$)/.test(route)) return next(new ForbiddenError("Parents can access only their own family portal."));
      if (user.parentPasswordPending && !/^\/auth\/(me|logout|change-password)$/.test(route)) return next(new ForbiddenError("Change your temporary password first."));
    }
    if (user.role !== "SUPER_ADMIN" && user.subscriptionAccess) {
      const reason = checkSubscriptionAccess(user.subscriptionAccess, req.method, req.baseUrl + req.path, user.role);
      if (reason) return next(new ForbiddenError(reason));
    }
    next();
  });
}

export function authenticate(req: Request, res: Response, next: NextFunction) {
  return authenticateSession(req, res, next, false);
}

export function authenticateStaffAccount(req: Request, res: Response, next: NextFunction) {
  return authenticateSession(req, res, next, true);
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

export function requireSchoolContext(req: Request, _res: Response, next: NextFunction) {
  getSchoolId(req);
  next();
}
