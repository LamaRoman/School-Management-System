import * as repository from "./feeClearing.repository";
import { Prisma } from "@prisma/client";
import { feeReceiptTiming } from "../payments/feeReceiptDate.service";

export async function feeClearingDetails(
  tx: Prisma.TransactionClient, schoolId: string, ledgerId: string, date: string, page: number,
) {
  const pageSize = 20;
  const [breakdown, balance] = await Promise.all([
    repository.listUnrecognizedReceipts(tx, schoolId, ledgerId, date, page, pageSize),
    repository.sumClearingLines(tx, schoolId, ledgerId, date),
  ]);

  const { total, count, rows } = breakdown[0];
  const otherEntries = new Prisma.Decimal(balance._sum.credit ?? 0).minus(balance._sum.debit ?? 0).minus(total);
  return {
    total: new Prisma.Decimal(total).toFixed(2),
    otherEntries: otherEntries.toFixed(2),
    pages: Math.ceil(count / pageSize),
    rows: rows.map(row => ({
      ...row,
      advance: feeReceiptTiming([{ ...row, academicYear: { yearBS: row.yearBS } }]).feeTiming === "ADVANCE",
      amount: new Prisma.Decimal(row.amount).toFixed(2),
    })),
  };
}
