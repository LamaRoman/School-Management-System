import { InventoryLedgerRole, Prisma } from "@prisma/client";
import { BusinessRuleError } from "../../errors/BusinessRuleError";
import { ConflictError } from "../../errors/ConflictError";
import { NotFoundError } from "../../errors/NotFoundError";
import { saveMonthChange } from "../fees/billing/feeTimeline.service";
import { feeStartSelection, startMonthFor } from "../fees/billing/feeObligations.service";
import { todayInNepalBS } from "../fees/payments/feeReceiptDate.service";

export interface StudentStockScope { studentId: string; academicYearId: string }
export const studentStockRole = InventoryLedgerRole.STUDENT_STOCK_RECEIVABLE;
export const managedChargeSelect = {
  id: true, studentId: true, academicYearId: true, amount: true, frequency: true, monthChanges: true, feeCategoryId: true,
  feeCategory: { select: { stockLabel: true, feePayments: { where: { deletedAt: null }, select: { amount: true } } } },
} satisfies Prisma.StudentFeeAssignmentSelect;
export type ManagedCharge = Prisma.StudentFeeAssignmentGetPayload<{ select: typeof managedChargeSelect }>;

export async function validateStudentStockScope(tx: Prisma.TransactionClient, schoolId: string, scope: StudentStockScope, date: string) {
  const year = await tx.academicYear.findFirst({ where: { id: scope.academicYearId, schoolId, isActive: true }, select: { yearBS: true } });
  const student = await tx.student.findFirst({
    where: { id: scope.studentId, isActive: true, status: "ACTIVE", section: { grade: { academicYearId: scope.academicYearId, academicYear: { schoolId } } } },
    select: { id: true, name: true, feeStarts: feeStartSelection(scope.academicYearId) },
  });
  if (!year || !student) throw new NotFoundError("Choose an active student in this school's active academic year.");
  if (date !== todayInNepalBS() || year.yearBS !== date.slice(0, 4))
    throw new BusinessRuleError("Issue or return stock in the current active academic year.");
  const month = Number(date.slice(5, 7));
  if (month < startMonthFor(student)) throw new BusinessRuleError("The student's fee start is after the current month.");
  return { student, month };
}

export async function studentReceivableLedger(tx: Prisma.TransactionClient, schoolId: string) {
  const existing = await tx.accountingLedger.findUnique({ where: { schoolId_inventoryRole: { schoolId, inventoryRole: studentStockRole } } });
  if (existing) return existing;
  const prefix = "INV-STUDENT-AR";
  const used = new Set((await tx.accountingLedger.findMany({ where: { schoolId, code: { startsWith: prefix } }, select: { code: true } })).map(row => row.code));
  let code = prefix;
  for (let suffix = 2; used.has(code); suffix++) code = prefix + "-" + suffix;
  return tx.accountingLedger.create({ data: { schoolId, code, name: "Student Stock Receivables", group: "CURRENT_ASSETS", inventoryRole: studentStockRole } });
}

export async function createStockCharge(
  tx: Prisma.TransactionClient, schoolId: string, scope: StudentStockScope, month: number,
  fiscalRef: string, position: number, itemName: string, quantity: Prisma.Decimal, amount: Prisma.Decimal,
) {
  if (amount.lte(0) || amount.gt(500_000)) throw new BusinessRuleError("Each student stock charge must be between Rs 0.01 and Rs 500,000.00.");
  const name = "Stock · " + itemName + " · " + fiscalRef + " · " + (position + 1);
  const stockLabel = itemName + " × " + quantity.toString();
  const category = await tx.feeCategory.create({ data: { schoolId, name, stockLabel, description: "Managed inventory charge. Not a recurring fee." } });
  const rate = { frequency: "STOCK", amount: amount.toNumber() };
  return tx.studentFeeAssignment.create({
    data: { ...scope, feeCategoryId: category.id, ...rate, monthChanges: saveMonthChange(null, month, null, rate) },
    select: { id: true },
  });
}

export const stockChargePaid = (charge: ManagedCharge) =>
  charge.feeCategory.feePayments.reduce((sum, payment) => sum.plus(payment.amount), new Prisma.Decimal(0)).toDecimalPlaces(2);

export async function reduceStockCharge(tx: Prisma.TransactionClient, charge: ManagedCharge, scope: StudentStockScope, month: number, amount: Prisma.Decimal) {
  if (charge.studentId !== scope.studentId || charge.academicYearId !== scope.academicYearId || !charge.feeCategory.stockLabel || charge.frequency !== "STOCK")
    throw new BusinessRuleError("Choose a stock issue belonging to this student and academic year.");
  const remaining = new Prisma.Decimal(charge.amount).minus(amount).toDecimalPlaces(2);
  if (remaining.lt(0)) throw new ConflictError("Return exceeds the remaining stock charge.");
  const unpaid = Prisma.Decimal.max(new Prisma.Decimal(charge.amount).minus(stockChargePaid(charge)), 0);
  const refundCredit = Prisma.Decimal.max(amount.minus(unpaid), 0);
  const changes = charge.monthChanges as unknown as { month: number; value: { amount: number; frequency: string } }[];
  if (!changes?.length || changes[changes.length - 1].month > month) throw new ConflictError("Stock charge history requires review.");
  const rate = { frequency: "STOCK", amount: remaining.toNumber() };
  await tx.studentFeeAssignment.update({ where: { id: charge.id },
    data: { ...rate, monthChanges: saveMonthChange(charge, month, null, rate) } });
  return refundCredit;
}
