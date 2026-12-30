import type { Request, Response } from "express";
import { AuthenticationError } from "../../errors/AuthenticationError";
import { sendSuccess } from "../../shared/http/response";
import logger from "../../utils/logger";
import { clearAccessCookie, clearRefreshCookie, setSessionCookies } from "./auth.cookies";
import * as auth from "./auth.service";
import * as staffEmail from "./staffEmailActions";
import { refreshTokenSchema, type ChangePasswordInput, type LoginInput } from "./auth.validation";

export async function login(req: Request<{}, unknown, LoginInput>, res: Response) {
  const session = await auth.login(req.body);
  clearAccessCookie(res);
  clearRefreshCookie(res);
  setSessionCookies(res, session);
  sendSuccess(res, session);
}

export async function refresh(req: Request, res: Response) {
  const token = refreshTokenSchema.safeParse(req.cookies?.refreshToken || req.body?.refreshToken);
  if (!token.success) {
    clearAccessCookie(res);
    throw new AuthenticationError("Refresh token required");
  }

  const session = await auth.refresh(token.data).catch(error => {
    if (error instanceof AuthenticationError) {
      clearAccessCookie(res);
      clearRefreshCookie(res);
    }
    throw error;
  });
  setSessionCookies(res, session);
  sendSuccess(res, session);
}

export async function getProfile(req: Request, res: Response) {
  sendSuccess(res, await auth.getProfile(req.user!.userId));
}

export async function resendActivation(req: Request, res: Response) {
  res.set("Cache-Control", "no-store");
  if (!req.user!.emailVerified) await staffEmail.resendStaffActivation(req.user!.userId);
  sendSuccess(res, { message: req.user!.emailVerified ? "Your email is already verified." : "Check your inbox for the activation link." });
}

export async function activateEmail(req: Request<{}, unknown, { token: string }>, res: Response) {
  res.set("Cache-Control", "no-store");
  await staffEmail.activateStaffEmail(req.body.token);
  sendSuccess(res, { message: "Staff email activated" });
}

export function forgotPassword(req: Request<{}, unknown, { email: string }>, res: Response) {
  res.set("Cache-Control", "no-store");
  // Match the response and response timing regardless of account or delivery status.
  void staffEmail.requestStaffPasswordReset(req.body.email).catch(() => {
    logger.warn("Staff password reset email could not be sent");
  });
  sendSuccess(res, { message: "If this is a verified staff email, a password reset link will be sent." }, 202);
}

export async function resetPassword(req: Request<{}, unknown, { token: string; password: string }>, res: Response) {
  res.set("Cache-Control", "no-store");
  await staffEmail.resetStaffPassword(req.body.token, req.body.password);
  sendSuccess(res, { message: "Password reset. Sign in with your new password." });
}

export async function completeStaffSetup(req: Request<{}, unknown, { token: string; password: string }>, res: Response) {
  res.set("Cache-Control", "no-store");
  await staffEmail.completeStaffSetup(req.body.token, req.body.password);
  sendSuccess(res, { message: "Staff account ready. Sign in with your new password." });
}

export async function changePassword(req: Request<{}, unknown, ChangePasswordInput>, res: Response) {
  await auth.changePassword(req.user!.userId, req.body);
  sendSuccess(res, { message: "Password changed successfully" });
}

export async function logout(req: Request, res: Response) {
  const { userId, sessionVersion = 0 } = req.user!;
  await auth.logout(userId, sessionVersion);
  clearAccessCookie(res);
  clearRefreshCookie(res);
  sendSuccess(res, { message: "Logged out" });
}
