import type { Request, Response } from "express";
import { AuthenticationError } from "../../errors/AuthenticationError";
import { sendSuccess } from "../../shared/http/response";
import { clearAccessCookie, clearRefreshCookie, setSessionCookies } from "./auth.cookies";
import * as auth from "./auth.service";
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
