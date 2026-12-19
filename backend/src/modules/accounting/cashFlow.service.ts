import { Prisma } from "@prisma/client";
import prisma from "../../utils/prisma";

const sections = ["operating", "investing", "financing", "openingEntries", "unclassified"] as const;
type Section = typeof sections[number];

interface CashMovement {
  number: number | null;
  date: string | null;
  narration: string | null;
  amount: Prisma.Decimal;
  sections: Section[];
}

export async function cashFlowStatement(schoolId: string, from: string, to: string) {
  // Group earlier cash postings into the opening balance and keep in-period
  // vouchers separate in the same database snapshot.
  const movements = await prisma.$queryRaw<CashMovement[]>`
    WITH entries AS (
      SELECT journal.number, journal.posting_date AS date, journal.narration,
             line.debit - line.credit AS balance,
             CASE
               WHEN ledger."group" IN ('CASH_IN_HAND', 'BANK_ACCOUNTS') THEN NULL
               WHEN ledger.fee_role IN ('RECEIPTS_CLEARING', 'DEPOSITS_IN_TRANSIT')
                 OR ledger.inventory_role IN ('INPUT_VAT', 'OUTPUT_VAT') THEN 'operating'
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

  const zero = new Prisma.Decimal(0);
  const grouped = new Map(sections.map(section => [section, { inflows: zero, outflows: zero, net: zero }]));
  let openingBalance = zero;
  let netChange = zero;
  const unclassifiedVouchers = [];
  for (const movement of movements) {
    if (movement.number === null) {
      openingBalance = movement.amount;
      continue;
    }
    const section = movement.sections.length === 1 ? movement.sections[0] : "unclassified";
    const totals = grouped.get(section)!;
    const amount = movement.amount;
    if (amount.isPositive()) totals.inflows = totals.inflows.plus(amount);
    else totals.outflows = totals.outflows.minus(amount);
    totals.net = totals.net.plus(amount);
    netChange = netChange.plus(amount);
    if (section === "unclassified") unclassifiedVouchers.push({
      number: movement.number, date: movement.date, narration: movement.narration, amount: amount.toFixed(2),
    });
  }

  return {
    from, to,
    openingBalance: openingBalance.toFixed(2),
    netChange: netChange.toFixed(2),
    closingBalance: openingBalance.plus(netChange).toFixed(2),
    sections: Array.from(grouped, ([section, totals]) => ({
      section, inflows: totals.inflows.toFixed(2), outflows: totals.outflows.toFixed(2), net: totals.net.toFixed(2),
    })),
    unclassifiedVouchers,
  };
}
