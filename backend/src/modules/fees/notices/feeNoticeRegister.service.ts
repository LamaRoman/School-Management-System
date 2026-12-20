import { buildInvoice,issueNotice,noticeAmounts,type InvoiceResult } from "./feeNotice.service";
import { nepaliMonths,feeMinorUnits,feeRupees } from "../billing/feeObligations.service";
import { assertPostingDate,lockBooks } from "../../accounting/accounting.service";
import { todayInNepalBS } from "../payments/feeReceiptDate.service";
import { Prisma } from "@prisma/client";
import { ConflictError } from "../../../errors/ConflictError";
import { NotFoundError } from "../../../errors/NotFoundError";
import { verifyAcademicYear,verifySection,verifyStudent } from "../../schools/schoolScope";
import type { AuthPayload } from "../../auth/auth";
import type { z } from "zod";
import type * as validation from "../fee.validation";
import * as repository from "./feeNoticeRegister.repository";
import { inSchoolTransaction } from "../../schools/schoolTransaction";

export async function issueNotices(schoolId: string, actor: AuthPayload, body: z.infer<typeof validation.issueNoticesSchema>) {
  const { studentId, sectionId, academicYearId, month, dueDate } = body;
  await verifyAcademicYear(academicYearId, schoolId);
  if (dueDate !== undefined) assertPostingDate(dueDate);
  const issue = (id: string) => issueNotice(schoolId, academicYearId, id, month, actor.userId, dueDate);
  if (studentId) {
    await verifyStudent(studentId, schoolId);
    const snapshot = await issue(studentId);
    if (!snapshot) throw new ConflictError("This month precedes the fee start or the notice was cancelled. Check the ledger and notice history.");
    return snapshot;
  }
  await verifySection(sectionId!, schoolId);
  const students = await repository.listNoticeStudents(sectionId);
  const notices = [];
  for (const student of students) {
    const snapshot = await issue(student.id);
    if (snapshot) notices.push(snapshot);
  }
  return notices;
}

export async function changeNotice(schoolId: string, actor: AuthPayload, params: { id: string }, body: z.infer<typeof validation.changeNoticeSchema>) {
  const actorId = actor.userId;
  const { version, action, reason, dueDate } = body;
  if (dueDate !== undefined) assertPostingDate(dueDate);
  const result = await inSchoolTransaction(schoolId, async tx => {
    await lockBooks(tx, schoolId);
    const notice = await repository.findNoticeForChange(tx, params.id, schoolId);
    if (!notice) throw new NotFoundError("Notice unavailable.");
    if (notice.version !== version || notice.cancelledAt) throw new ConflictError("Refresh this notice before continuing.");
    const { id, studentId, academicYearId, month, reference } = notice;
    const old = notice.snapshot as Prisma.InputJsonObject;
    await repository.createNoticeRevision(tx, { noticeId: id, version, actorId, snapshot: old, reason, action });
    const next = action === "REVISE" ? {
      ...await buildInvoice(studentId, academicYearId, month, tx),
      school: old.school, reference, version: version + 1, noticeDate: todayInNepalBS(),
      dueDate: dueDate ?? notice.dueDate,
    } : null;
    await repository.recordNoticeAudit(tx, { userId: actorId, entity: "FeeNotice", entityId: id,
      action: next ? "NOTICE_REVISED" : "NOTICE_CANCELLED", detail: { reason, reference, version } });
    return repository.applyNoticeChange(tx, id, schoolId, next ? { snapshot: next, dueDate: next.dueDate, version: version + 1 } : { cancelledAt: new Date() });
  });
  return result;
}

export async function noticeHistory(schoolId: string, params: { id: string }) {
  const record = await inSchoolTransaction(schoolId, tx => repository.findNoticeHistory(tx, schoolId, params.id));
  if (!record) throw new NotFoundError("Notice unavailable.");
  return record;
}

export async function listNotices(schoolId: string, query: z.infer<typeof validation.listNoticesSchema>) {
  const { academicYearId, reference, studentId, gradeId, sectionId, month, name, before, noticeDate, register } = query;
  const notices = await inSchoolTransaction(schoolId, tx => repository.listNoticeRegister(tx, { schoolId, academicYearId, reference, studentId, month,
      cancelledAt: register ? undefined : null,
      student: { name: name ? { contains: name, mode: "insensitive" } : undefined, sectionId, section: { gradeId } },
      snapshot: noticeDate ? { path: ["noticeDate"], equals: noticeDate } : undefined,
      id: before ? { lt: before } : undefined,
    }, register ? 31 : 50));
  const page = register ? notices.slice(0, 30) : notices;
  const balances = new Map<string, Map<string, number>>();
  const today = todayInNepalBS();
  for (const row of page) {
    if (!row.cancelledAt && !balances.has(row.studentId)) {
      const current = await buildInvoice(row.studentId, academicYearId, nepaliMonths[11]);
      balances.set(row.studentId, noticeAmounts(current));
    }
  }
  const rows = page.map(notice => {
    const snapshot = notice.snapshot as unknown as InvoiceResult;
    const live = balances.get(notice.studentId);
    let remaining = 0;
    for (const [key, original] of noticeAmounts(snapshot)) remaining += Math.min(original, live?.get(key) ?? 0);
    const overdue = !notice.cancelledAt && remaining > 0 && !!notice.dueDate && notice.dueDate < today;
    const status = notice.cancelledAt ? "Cancelled" : remaining === 0 ? "Settled"
      : remaining < feeMinorUnits(snapshot.grandTotal) ? "Partial" : "Outstanding";
    return { ...notice, remaining: notice.cancelledAt ? null : feeRupees(remaining), status, overdue };
  });
  return register
    ? { rows, next: notices.length > page.length ? page.at(-1)?.id : null } : rows;
}
