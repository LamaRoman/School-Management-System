import type { Prisma } from "@prisma/client";
import prisma from "../../../utils/prisma";

type Section = "operating" | "investing" | "financing" | "openingEntries" | "unclassified";

interface CashMovement {
  number: number | null;
  date: string | null;
  narration: string | null;
  amount: Prisma.Decimal;
  sections: Section[];
}

export function listCashMovements(schoolId: string, from: string, to: string) {
  return prisma.$queryRaw<CashMovement[]>`
    WITH entries AS (
      SELECT journal.number, journal.posting_date AS date, journal.narration,
             line.debit - line.credit AS balance,
             CASE
               WHEN ledger."group" IN ('CASH_IN_HAND', 'BANK_ACCOUNTS') THEN NULL
               WHEN ledger.fee_role IN ('RECEIPTS_CLEARING', 'DEPOSITS_IN_TRANSIT')
                 OR ledger.inventory_role IN ('INPUT_VAT', 'OUTPUT_VAT', 'STUDENT_REFUND_CREDIT') THEN 'operating'
               WHEN ledger."group" IN ('DIRECT_INCOME', 'INDIRECT_INCOME', 'DIRECT_EXPENSES', 'INDIRECT_EXPENSES', 'SUNDRY_CREDITORS', 'SUNDRY_DEBTORS') THEN 'operating'
               WHEN ledger."group" = 'FIXED_ASSETS' THEN 'investing'
               WHEN ledger."group" = 'CAPITAL_ACCOUNT' AND ledger.code = '3000'
                 AND ledger.name = 'Opening Balance Equity' THEN 'openingEntries'
               WHEN ledger."group" = 'CAPITAL_ACCOUNT' THEN 'financing'
               ELSE 'unclassified'
             END AS section
      FROM accounting_journals journal
      JOIN accounting_lines line ON line.journal_id = journal.id AND line.school_id = journal.school_id
      JOIN accounting_ledgers ledger ON ledger.id = line.ledger_id AND ledger.school_id = journal.school_id
      WHERE journal.school_id = ${schoolId} AND journal.posting_date <= ${to}
        AND (journal.posting_date >= ${from} OR ledger."group" IN ('CASH_IN_HAND', 'BANK_ACCOUNTS'))
    )
    SELECT CASE WHEN date >= ${from} THEN number END AS number,
           CASE WHEN date >= ${from} THEN date END AS date,
           CASE WHEN date >= ${from} THEN narration END AS narration,
           SUM(balance) FILTER (WHERE section IS NULL) AS amount,
           COALESCE(ARRAY_AGG(DISTINCT section) FILTER (WHERE section IS NOT NULL AND balance <> 0), ARRAY[]::text[]) AS sections
    FROM entries
    GROUP BY 1, 2, 3
    HAVING SUM(balance) FILTER (WHERE section IS NULL) <> 0
    ORDER BY 2, 1
  `;
}
