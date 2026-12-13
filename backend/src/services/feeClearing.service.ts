import { Prisma } from "@prisma/client";
import { feeReceiptTiming } from "./feeReceiptDate.service";

interface ClearingRow {
  receiptNumber: string;
  paidMonth: string | null;
  yearBS: string;
  student: string;
  receivedFrom: string | null;
  paymentDate: string;
  paymentMethod: string | null;
  amount: string;
}

export async function feeClearingDetails(
  tx: Prisma.TransactionClient, schoolId: string, ledgerId: string, date: string, page: number,
) {
  const pageSize = 20;
  const [breakdown, balance] = await Promise.all([
    tx.$queryRaw<{ total: string; count: number; rows: ClearingRow[] }[]>`
      WITH unrecognized AS (
        SELECT payment.receipt_number AS "receiptNumber",
               payment.paid_month AS "paidMonth", year.year_bs AS "yearBS",
               COALESCE(payment.receipt_student->>'name', student.name) AS student,
               payment.received_from AS "receivedFrom", receipt.posting_date AS "paymentDate",
               payment.payment_method AS "paymentMethod",
               ROUND(SUM(payment.amount::numeric), 2) AS amount
        FROM academic_years year
        JOIN fee_payments payment ON payment.academic_year_id = year.id
        JOIN students student ON student.id = payment.student_id
        JOIN accounting_journals receipt ON receipt.school_id = year.school_id
          AND receipt.fee_receipt_number = payment.receipt_number AND receipt.kind = 'RECEIPT'
        LEFT JOIN accounting_journals recognition ON recognition.id = payment.recognition_journal_id
          AND recognition.school_id = year.school_id
        WHERE year.school_id = ${schoolId} AND receipt.posting_date <= ${date}
          AND (payment.deleted_at IS NULL OR payment.correction_date > ${date})
          AND (recognition.id IS NULL OR recognition.posting_date > ${date})
          AND EXISTS (
            SELECT 1 FROM accounting_lines line
            WHERE line.journal_id = receipt.id AND line.school_id = year.school_id
              AND line.ledger_id = ${ledgerId} AND line.credit > 0
          )
        GROUP BY 1, 2, 3, 4, 5, 6, 7
      )
      SELECT COALESCE(SUM(amount), 0)::text AS total, COUNT(*)::int AS count,
        COALESCE((
          SELECT json_agg(result)
          FROM (
            SELECT "receiptNumber", "paidMonth", "yearBS", student, "receivedFrom", "paymentDate",
                   "paymentMethod", amount::text AS amount
            FROM unrecognized
            ORDER BY "paymentDate" DESC, "receiptNumber" DESC, "paidMonth", "yearBS", student, "receivedFrom", "paymentMethod"
            LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}
          ) result
        ), '[]'::json) AS rows
      FROM unrecognized
    `,
    tx.accountingLine.aggregate({
      where: { schoolId, ledgerId, journal: { postingDate: { lte: date } } },
      _sum: { debit: true, credit: true },
    }),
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
