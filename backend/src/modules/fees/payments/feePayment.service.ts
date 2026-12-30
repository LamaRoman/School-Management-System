import { noticeAmounts,type InvoiceResult } from "../notices/feeNotice.service";
import { startMonthFor,buildExamMonthMap,nepaliMonths,feeObligations,feeAllocationKey,feeMinorUnits,feeRupees,groupByKey } from "../billing/feeObligations.service";
import { createHash,randomUUID } from "node:crypto";
import { assertPostingDate,createJournal,lockBooks } from "../../accounting/accounting.service";
import { autoRecognizeReceipt } from "../accounting/autoFeeRecognition.service";
import { postFeeReceipt } from "../accounting/feeAccounting.service";
import { normalizeReceiptDate,todayInNepalBS } from "./feeReceiptDate.service";
import { Prisma } from "@prisma/client";
import { NotFoundError } from "../../../errors/NotFoundError";
import { ConflictError } from "../../../errors/ConflictError";
import { BusinessRuleError } from "../../../errors/BusinessRuleError";
import { verifyAcademicYear,verifyStudent } from "../../schools/schoolScope";
import { snapshotReceiptStudent } from "./feeReceiptSnapshot.service";
import type { AuthPayload } from "../../auth/auth";
import type { z } from "zod";
import type * as validation from "../fee.validation";
import * as repository from "./feePayment.repository";
import { inTransaction } from "../fee.repository";
import { inSchoolTransaction } from "../../schools/schoolTransaction";

async function paymentBalances(
  tx: Prisma.TransactionClient, gradeId: string, academicYearId: string,
  assignments: Parameters<typeof feeObligations>[1], overrides: Parameters<typeof feeObligations>[2],
  payments: { feeCategoryId: string; paidMonth: string | null; amount: number }[], startMonth: number,
) {
  const [structures, routines] = await Promise.all([
    repository.fetchGradeRates(tx, gradeId, academicYearId),
    repository.fetchExamDates(tx, gradeId),
  ]);
  const obligations = feeObligations(
    structures, assignments, overrides, buildExamMonthMap(routines), startMonth,
  );
  const balances = new Map<string, number>();
  for (const fee of obligations) {
    const key = feeAllocationKey(fee.feeCategoryId, fee.paidMonth);
    balances.set(key, (balances.get(key) ?? 0) + feeMinorUnits(fee.amount));
  }
  for (const payment of payments) {
    const key = feeAllocationKey(payment.feeCategoryId, payment.paidMonth);
    balances.set(key, (balances.get(key) ?? 0) - feeMinorUnits(payment.amount));
  }

  return balances;
}

export async function listPayments(schoolId: string, query: ReturnType<typeof validation.paymentsQuery>) {
  const { studentId, academicYearId, pageNum, pageSize } = query;
  const where: Prisma.FeePaymentWhereInput = { deletedAt: null, academicYear: { schoolId } };
  if (studentId !== undefined) {
    await verifyStudent(studentId, schoolId);
    where.studentId = studentId;
  }
  if (academicYearId !== undefined) {
    await verifyAcademicYear(academicYearId, schoolId);
    where.academicYearId = academicYearId;
  }
  const [payments, total] = await Promise.all([
    repository.listPayments(where, pageNum, pageSize),
    repository.countPayments(where),
  ]);
  return { data: payments, total, page: pageNum, pages: Math.ceil(total / pageSize) };
}

export async function correctFeeStart(schoolId: string, actor: AuthPayload, params: { studentId: string }, body: z.infer<typeof validation.correctFeeStartSchema>) {
  const { studentId } = params;
  const { academicYearId, feeStartMonth: month, previousMonth, reason } = body;
  await inSchoolTransaction(schoolId, async tx => {
    await lockBooks(tx, schoolId);
    const student = await repository.findFeeStartStudent(tx, studentId, academicYearId, schoolId);
    if (!student) throw new NotFoundError("Student not found in this school year.");
    if (startMonthFor(student) !== previousMonth) throw new ConflictError("Refresh the ledger before correcting the start month.");
    if (month === previousMonth) return;
    const where = { studentId, academicYearId };
    const notice = await repository.findEarlierNotice(tx, { ...where, schoolId, cancelledAt: null, month: { in: nepaliMonths.slice(0, month - 1) } });
    if (notice) throw new ConflictError("Review and cancel earlier fee notices first.");
    const payments = await repository.listPaymentsForStart(tx, where);
    if (payments.length) {
      const assignments = await repository.listAssignmentsForStart(tx, where);
      const overrides = await repository.listOverridesForStart(tx, where);
      const balances = await paymentBalances(tx, student.section.gradeId, academicYearId, assignments, overrides, payments, month);
      if ([...balances.values()].some(amount => amount < 0)) throw new ConflictError("This change conflicts with an existing payment.");
    }
    await repository.upsertFeeStart(tx, where, month);
    await repository.recordFeeStartAudit(tx, {
      userId: actor.userId, action: "FEE_START_CORRECTED", entity: "Student", entityId: studentId,
      detail: { academicYearId, previousMonth: nepaliMonths[previousMonth - 1], feeStartMonth: nepaliMonths[month - 1], reason },
    });
  });
  return { feeStartMonth: nepaliMonths[month - 1] };
}

type ReceiptAmount = z.infer<typeof validation.collectPaymentsSchema>["items"][number];

function receiptAllocation(items: ReceiptAmount[]) {
  const totals = new Map<string, number>();
  for (const item of items) {
    const key = feeAllocationKey(item.feeCategoryId, item.paidMonth ?? null);
    totals.set(key, (totals.get(key) ?? 0) + feeMinorUnits(item.amount));
  }
  return totals;
}

function receiptMethod(method?: string | null) {
  return method?.trim().toLowerCase() || "cash";
}

async function findMatchingReceipt(
  tx: Prisma.TransactionClient,
  scope: { studentId: string; academicYearId: string },
  date: string,
  method: string | undefined,
  items: ReceiptAmount[],
) {
  const lines = await repository.listSameDayReceiptLines(tx, scope, date);
  const receipts = groupByKey(lines.filter(line => receiptMethod(line.paymentMethod) === receiptMethod(method)), line => line.receiptNumber!);
  const requested = receiptAllocation(items);
  for (const [receiptNumber, receiptLines] of receipts) {
    const recorded = receiptAllocation(receiptLines);
    if (recorded.size === requested.size && [...requested].every(([key, amount]) => recorded.get(key) === amount)) {
      return receiptNumber;
    }
  }
}

export async function collectPayments(schoolId: string, ipAddress: string | undefined, actor: AuthPayload, body: z.infer<typeof validation.collectPaymentsSchema>, transaction?: Prisma.TransactionClient) {
  const { studentId, academicYearId, paymentDate, paymentMethod, remarks, receivedFrom, noticeReference, externalReceipt, requestKey, confirmedRepeatOf, items } = body;
  const date = normalizeReceiptDate(paymentDate);
  assertPostingDate(date);
  const amount = items.reduce((sum, item) => sum.plus(item.amount), new Prisma.Decimal(0));
  if (!amount.greaterThan(0)) throw new BusinessRuleError("The receipt total must be positive.");

  const createdById = actor.userId;
  const paymentData = {
    studentId, academicYearId, paymentDate: date, paymentMethod: paymentMethod || null, remarks: remarks ?? null,
    ...(receivedFrom ? { receivedFrom } : {}),
  };
  // Prefix the key so a manually entered voucher cannot collide with a fee request.
  const postingKey = `school-fee:${requestKey ?? randomUUID()}`;
  const requestHash = createHash("sha256").update(JSON.stringify({ ...paymentData, items, noticeReference, externalReceipt })).digest("hex");
  const run = async (tx: Prisma.TransactionClient) => {
    await lockBooks(tx, schoolId);

    const prior = await repository.findPostedPaymentRequest(tx, schoolId, postingKey);
    if (prior) {
      if (prior.requestHash !== requestHash || !prior.feeReceiptNumber) {
        throw new ConflictError("This payment request was already used with different details.");
      }
      return { receiptNumber: prior.feeReceiptNumber, createdCount: 0 };
    }

    const notices = await repository.listActiveNotices(tx, schoolId, studentId, academicYearId);
    const selected = notices.find(n => n.reference === noticeReference);
    if (noticeReference && !selected) throw new ConflictError("Notice does not belong to this student and year.");
    // Each payment line has one source notice. Overlapping notices share the underlying fee balance.
    const sourceByFee = new Map<string, { noticeId: string; noticeVersion: number }>();
    for (const notice of selected ? [selected, ...notices] : notices) {
      for (const key of noticeAmounts(notice.snapshot as unknown as InvoiceResult).keys()) {
        if (!sourceByFee.has(key)) sourceByFee.set(key, { noticeId: notice.id, noticeVersion: notice.version });
      }
    }
    const categoryIds = [...new Set(items.map(item => item.feeCategoryId))];
    const [student, academicYear, school, categories, overrides, assignments, payments] = await Promise.all([
      repository.findReceiptStudent(tx, studentId, schoolId, academicYearId),
      repository.findAcademicYear(tx, academicYearId, schoolId),
      repository.findReceiptSchool(tx, schoolId),
      repository.listReceiptCategories(tx, categoryIds, schoolId),
      repository.listReceiptOverrides(tx, studentId, academicYearId),
      repository.listReceiptAssignments(tx, studentId, academicYearId),
      repository.listExistingPayments(tx, studentId, academicYearId, categoryIds),
    ]);
    if (!student || !academicYear || categories.length !== categoryIds.length) {
      throw new NotFoundError("Student, academic year, or fee category not found in this school.");
    }

    if (Number(academicYear.yearBS) > Number(student.section.grade.academicYear.yearBS)) throw new ConflictError("Re-enroll the returning student before collecting fees for the new year.");

    if (items.some(item => item.paidMonth && nepaliMonths.indexOf(item.paidMonth) + 1 < startMonthFor(student))) {
      throw new ConflictError("Cannot collect fees for months before this student's fee start.");
    }
    const balances = await paymentBalances(tx, student.section.grade.id, academicYearId, assignments, overrides, payments, startMonthFor(student));
    const categoryNames = new Map(categories.map(category => [category.id, category.name]));
    for (const item of items) {
      const key = feeAllocationKey(item.feeCategoryId, item.paidMonth ?? null);
      const balance = balances.get(key) ?? 0;
      const amount = feeMinorUnits(item.amount);
      if (balance < amount) {
        const feeName = categoryNames.get(item.feeCategoryId);
        const period = item.paidMonth ? ` for ${item.paidMonth}` : "";
        throw new ConflictError(`${feeName}${period} has only Rs ${feeRupees(Math.max(0, balance)).toFixed(2)} due. Refresh the fee ledger before collecting.`);
      }
      balances.set(key, balance - amount);
    }

    const scope = { studentId, academicYearId };
    if (externalReceipt) {
      // Parent-submitted bank references are reserved school-wide, even if a
      // manual collector uses different whitespace or case. Only the internal
      // atomic proof acceptance transaction may post its reserved reference.
      const reservation=await tx.parentPaymentProof.findUnique({where:{schoolId_referenceKey:{schoolId,referenceKey:repository.canonicalBankReference(externalReceipt)}},select:{id:true,status:true}});
      if(reservation && !(transaction && reservation.status==="PENDING" && requestKey==="parent-proof-"+reservation.id))throw new ConflictError("This bank reference belongs to a parent payment proof. Review it in the Parent Portal.");
      if(reservation && await repository.findSchoolBankReference(tx,schoolId,externalReceipt))throw new ConflictError("This bank reference has already been posted.");
      const existing = await repository.findExternalReceipt(tx, scope, externalReceipt);
      if (existing) throw new ConflictError(`This external receipt is already recorded as ${existing.receiptNumber}.`);
    } else {
      const matchingReceipt = await findMatchingReceipt(tx, scope, date, paymentMethod, items);
      if (matchingReceipt && matchingReceipt !== confirmedRepeatOf) return { matchingReceipt };
      if (!matchingReceipt && confirmedRepeatOf) {
        throw new ConflictError("The matching receipt changed. Review the ledger before recording the payment.");
      }
    }

    const { code, ...receiptSchool } = school;
    const receiptStudent = snapshotReceiptStudent(student);
    const prefix = code ?? schoolId.slice(-6).toUpperCase();
    const [counter] = await repository.nextReceiptCounter(tx, schoolId);
    const receiptNumber = `RCP-${prefix}-${String(counter.last_value).padStart(6, "0")}`;
    const journal = await postFeeReceipt(tx, {
      ...paymentData, schoolId, createdById, receiptNumber,
      requestKey: postingKey, requestHash, amount,
    });
    const created = await Promise.all(items.map(item => repository.createPayment(tx, {
        ...sourceByFee.get(feeAllocationKey(item.feeCategoryId, item.paidMonth ?? null)), externalReceipt,
        ...paymentData, feeCategoryId: item.feeCategoryId, amount: item.amount, paidMonth: item.paidMonth ?? null, receiptNumber,
        receiptCategoryName: categoryNames.get(item.feeCategoryId), receiptStudent, receiptSchool,
      })));
    await repository.recordPaymentsAudit(tx, created.map(payment => ({
        userId: createdById, action: "PAYMENT_CREATED", entity: "FeePayment", entityId: payment.id,
        detail: { receiptNumber, voucherNumber: journal.number, amount: payment.amount, paidMonth: payment.paidMonth },
        ipAddress: ipAddress ?? null,
      })));
    return { receiptNumber, createdCount: created.length };
  };
  const result = transaction ? await run(transaction) : await inSchoolTransaction(schoolId, run, { timeout: 15000 });

  if ("matchingReceipt" in result) return { matchingReceipt: result.matchingReceipt };
  // The parent proof route owns its enclosing transaction and calls after commit itself.
  if(!transaction && result.receiptNumber && items.some(item=>item.paidMonth)) await autoRecognizeReceipt(schoolId,result.receiptNumber);

  return {
      created: result.createdCount > 0,
      message: result.createdCount ? `${result.createdCount} payments recorded` : "Payment already recorded",
      receiptNumber: result.receiptNumber,
      totalAmount: amount.toNumber(),
    };
}

export async function correctPayment(schoolId: string, ipAddress: string | undefined, actor: AuthPayload, params: { id: string; reason: string }) {
  const userId = actor.userId;
  const result = await inTransaction(async tx => {
    await lockBooks(tx, schoolId);
    const payment = await repository.findPaymentForCorrection(tx, params.id, schoolId);
    if (!payment) throw new NotFoundError("Payment not found");
    if (payment.deletedAt) throw new BusinessRuleError("Payment already deleted");

    const original = payment.receiptNumber ? await repository.findOriginalJournal(tx, schoolId, payment.receiptNumber) : null;
    const correctionDate = todayInNepalBS();
    let reversalVoucherNumber: number | undefined;
    if (original && payment.amount > 0) {
      const amount = new Prisma.Decimal(payment.amount);
      const zero = new Prisma.Decimal(0);
      const lines = original.lines.map(line => line.debit.greaterThan(0)
        ? { ledgerId: line.ledgerId, debit: zero, credit: amount }
        : { ledgerId: line.ledgerId, debit: amount, credit: zero });
      if (payment.recognitionJournalId) {
        const [income, clearing] = await Promise.all([
          repository.findIncomeLedger(tx, schoolId, payment.feeCategoryId),
          repository.findClearingLedger(tx, schoolId),
        ]);
        lines.push({ ledgerId: income.id, debit: amount, credit: zero }, { ledgerId: clearing.id, debit: zero, credit: amount });
      }
      const reversal = await createJournal(tx, {
        schoolId, kind: "JOURNAL", postingDate: correctionDate, createdById: userId,
        narration: `Fee correction · ${payment.receiptNumber}`,
        requestKey: `school-fee-reversal:${payment.id}`,
        requestHash: createHash("sha256").update(payment.id).digest("hex"),
        lines,
      });
      reversalVoucherNumber = reversal.number;
    }
    await repository.markPaymentCorrected(tx, payment.id, correctionDate);
    await repository.recordCorrectionAudit(tx, {
        userId, action: "PAYMENT_DELETED", entity: "FeePayment", entityId: payment.id,
        detail: { receiptNumber: payment.receiptNumber, amount: payment.amount, reason: params.reason, correctedByEmail: actor.email, ...(reversalVoucherNumber ? { reversalVoucherNumber } : {}) },
        ipAddress: ipAddress ?? null,
      });
    return { paymentId: payment.id, receiptNumber: payment.receiptNumber, reversalVoucherNumber };
  });
  return { message: "Payment corrected. The original receipt is preserved.", ...result };
}
