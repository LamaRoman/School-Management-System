import { createHash, randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import type { Prisma, StaffEmailActionKind, UserRole } from "@prisma/client";
import { env } from "../../config/env";
import { BusinessRuleError } from "../../errors/BusinessRuleError";
import { NotFoundError } from "../../errors/NotFoundError";
import logger from "../../utils/logger";
import prisma from "../../utils/prisma";
import { sendStaffAccountEmail, staffEmailDeliveryConfigured } from "./staffEmailDelivery";
import { renderStaffAccountHtml } from "./staffAccount.email";

const staffRoles: UserRole[] = ["TEACHER", "ACCOUNTANT"];
const resendIntervalMs = 60 * 1000;
const emailActions = {
  VERIFY_EMAIL: {
    path: "/activate-staff-email",
    subject: "Activate your Zentara Shikshya staff email",
    message: "Activate your staff email to unlock your dashboard.",
    actionLabel: "Activate your email",
    expiresIn: "10 minutes",
    lifetimeMs: 10 * 60 * 1000,
  },
  RESET_PASSWORD: {
    path: "/reset-password",
    subject: "Reset your Zentara Shikshya password",
    message: "Use this link to set a new staff password.",
    actionLabel: "Reset your password",
    expiresIn: "10 minutes",
    lifetimeMs: 10 * 60 * 1000,
  },
  SET_PASSWORD: {
    path: "/set-up-staff-account",
    subject: "Set up your Zentara Shikshya staff account",
    message: "Set your password and verify your email to start using your staff account.",
    actionLabel: "Set up your staff account",
    expiresIn: "48 hours",
    lifetimeMs: 48 * 60 * 60 * 1000,
  },
} satisfies Record<StaffEmailActionKind, {
  path: string; subject: string; message: string; actionLabel: string; expiresIn: string; lifetimeMs: number;
}>;
const activeStaff: Prisma.UserWhereInput = {
  role: { in: staffRoles }, isActive: true, school: { isActive: true, deleteAfter: null },
};

export function isStaffRole(role: UserRole) {
  return staffRoles.includes(role);
}

function digest(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

function eligibleStaff(kind: StaffEmailActionKind): Prisma.UserWhereInput {
  return {
    ...activeStaff,
    staffPasswordSetupPending: kind === "SET_PASSWORD",
    emailVerifiedAt: kind === "RESET_PASSWORD" ? { not: null } : null,
  };
}

export async function prepareStaffPassword(password?: string) {
  return {
    password: await bcrypt.hash(password ?? randomBytes(32).toString("base64url"), 10),
    staffPasswordSetupPending: password === undefined,
  };
}

async function sendLink(userId: string, kind: StaffEmailActionKind, schoolId?: string) {
  if (!staffEmailDeliveryConfigured()) {
    throw new BusinessRuleError("Email delivery is unavailable. Contact your school administrator.");
  }
  const token = randomBytes(32).toString("base64url");
  const tokenHash = digest(token);
  const details = emailActions[kind];
  const link = new URL(details.path, env.FRONTEND_URL);
  link.hash = new URLSearchParams({ token }).toString();
  const email = await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId} FOR UPDATE`;
    const user = await tx.user.findFirst({
      where: { id: userId, schoolId, ...eligibleStaff(kind) },
      select: { email: true, sessionVersion: true },
    });
    if (!user) return;
    const now = Date.now();
    const previous = await tx.staffEmailAction.findUnique({ where: { userId_kind: { userId, kind } } });
    if (previous?.email === user.email && previous.expiresAt.getTime() > now + details.lifetimeMs - resendIntervalMs) {
      if (kind !== "RESET_PASSWORD") throw new BusinessRuleError("A link was recently sent. Wait a minute before requesting another.");
      return;
    }
    const fields = { ...user, tokenHash, expiresAt: new Date(now + details.lifetimeMs) };
    await tx.staffEmailAction.upsert({
      where: { userId_kind: { userId, kind } },
      create: { userId, kind, ...fields },
      update: fields,
    });
    return user.email;
  });
  if (!email) return false;
  try {
    await sendStaffAccountEmail(
      email,
      details.subject,
      [
        details.message,
        link.href,
        `This link can be used once and expires in ${details.expiresIn}.`,
        "If you weren't expecting this email, you can ignore it.",
      ].join("\n\n"),
      renderStaffAccountHtml({ ...details, link }),
    );
  } catch {
    await prisma.staffEmailAction.deleteMany({ where: { tokenHash } });
    logger.warn({ userId, kind }, "Staff account email delivery failed");
    throw new BusinessRuleError("Could not send the email. Please try again.");
  }
  return true;
}

export function resendStaffActivation(userId: string) {
  return sendLink(userId, "VERIFY_EMAIL");
}

export async function resendStaffSetup(schoolId: string, userId: string) {
  if (!await sendLink(userId, "SET_PASSWORD", schoolId)) {
    throw new NotFoundError("Pending staff account not found for an active school.");
  }
}

export async function sendInitialStaffEmail(userId: string, pendingSetup: boolean) {
  if (!staffEmailDeliveryConfigured()) return false;
  try {
    return await sendLink(userId, pendingSetup ? "SET_PASSWORD" : "VERIFY_EMAIL");
  } catch {
    // The account has already been saved. A replacement can be requested.
    logger.warn({ userId }, "Initial staff account email could not be sent");
    return false;
  }
}

export async function requestStaffPasswordReset(email: string) {
  if (!staffEmailDeliveryConfigured()) return;
  const users = await prisma.user.findMany({
    where: { email: { equals: email, mode: "insensitive" } },
    select: { id: true },
    take: 2,
  });
  if (users.length === 1) await sendLink(users[0].id, "RESET_PASSWORD");
}

async function consumeLink(token: string, kind: StaffEmailActionKind, password?: string) {
  const invalid = new BusinessRuleError("This link is invalid or expired. Request a new link.");
  const tokenHash = digest(token);
  const action = await prisma.staffEmailAction.findUnique({
    where: { tokenHash },
    include: { user: { select: { schoolId: true } } },
  });
  if (action?.kind !== kind || action.expiresAt <= new Date() || !action.user.schoolId) throw invalid;
  const { userId, email, sessionVersion, user: { schoolId } } = action;
  const passwordHash = password === undefined ? undefined : await bcrypt.hash(password, 10);
  await prisma.$transaction(async tx => {
    // Keep lock order consistent with school suspension and deletion.
    await tx.$queryRaw`SELECT id FROM schools WHERE id = ${schoolId} FOR UPDATE`;
    await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId} FOR UPDATE`;
    const consumed = await tx.staffEmailAction.deleteMany({ where: { tokenHash, expiresAt: { gt: new Date() } } });
    if (!consumed.count) throw invalid;
    const changed = await tx.user.updateMany({
      where: {
        id: userId, schoolId, email, ...eligibleStaff(kind),
        ...(passwordHash ? { sessionVersion } : {}),
      },
      data: passwordHash
        ? {
          password: passwordHash, sessionVersion: { increment: 1 },
          ...(kind === "SET_PASSWORD" ? { staffPasswordSetupPending: false, emailVerifiedAt: new Date() } : {}),
        }
        : { emailVerifiedAt: new Date() },
    });
    if (!changed.count) throw invalid;
    if (passwordHash) {
      await tx.refreshToken.deleteMany({ where: { userId } });
      await tx.loginAttempt.deleteMany({ where: { email: { equals: email, mode: "insensitive" } } });
    }
  });
}

export function activateStaffEmail(token: string) {
  return consumeLink(token, "VERIFY_EMAIL");
}

export function resetStaffPassword(token: string, password: string) {
  return consumeLink(token, "RESET_PASSWORD", password);
}

export function completeStaffSetup(token: string, password: string) {
  return consumeLink(token, "SET_PASSWORD", password);
}
