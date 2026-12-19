import { ForbiddenError } from "../../../errors/ForbiddenError";
import type { AuthPayload } from "../../auth/auth";
import { verifyGrade } from "../../schools/schoolScope";
import * as notices from "./notice.repository";
import type { CreateNotice, NoticeQuery, UpdateNotice } from "./notice.validation";

type Actor = Pick<AuthPayload, "userId" | "role">;

export function list(schoolId: string, actor: Actor, query: NoticeQuery) {
  const staff = actor.role === "TEACHER" || actor.role === "ACCOUNTANT";
  return notices.list(schoolId, {
    type: query.type,
    targetAudience: actor.role === "ADMIN" ? query.audience : undefined,
    gradeId: actor.role === "ADMIN" ? query.gradeId : undefined,
    isPublished: staff ? true : undefined,
    OR: staff ? [{ targetAudience: "ALL" }, { targetAudience: "TEACHERS" }, { createdById: actor.userId }] : undefined,
  });
}

export function get(schoolId: string, id: string) {
  return notices.find(schoolId, id);
}

export async function create(schoolId: string, actor: Actor, data: CreateNotice) {
  if ((actor.role === "TEACHER" || actor.role === "ACCOUNTANT") && data.targetAudience === "TEACHERS") {
    throw new ForbiddenError("You cannot create notices targeted only at teachers");
  }

  return notices.create({
    title: data.title,
    content: data.content,
    type: data.type,
    priority: data.priority,
    targetAudience: data.targetAudience,
    publishDate: data.publishDate,
    expiryDate: data.expiryDate || null,
    isPublished: data.isPublished,
    isPinned: data.isPinned,
    grade: data.gradeId ? { connect: { id: data.gradeId, academicYear: { schoolId } } } : undefined,
    createdBy: { connect: { id: actor.userId } },
  });
}

export async function requireEditAccess(schoolId: string, actor: Actor, id: string) {
  const { createdById } = await notices.findAuthor(schoolId, id);
  if (actor.role !== "ADMIN" && createdById !== actor.userId) {
    throw new ForbiddenError("You can only edit notices you created");
  }
}

export async function update(schoolId: string, id: string, data: UpdateNotice) {
  if (data.gradeId) await verifyGrade(data.gradeId, schoolId);
  return notices.update(schoolId, id, data);
}

export async function remove(schoolId: string, actor: Actor, id: string) {
  const { createdById } = await notices.findAuthor(schoolId, id);
  if (actor.role !== "ADMIN" && createdById !== actor.userId) {
    throw new ForbiddenError("You can only delete notices you created");
  }
  await notices.remove(schoolId, id);
}
