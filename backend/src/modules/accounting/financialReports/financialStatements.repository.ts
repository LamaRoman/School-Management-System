import type { LedgerGroup,Prisma } from "@prisma/client";
import prisma from "../../../utils/prisma";

type LedgerTotals = {
  id: string;
  code: string;
  name: string;
  group: LedgerGroup;
  debit: Prisma.Decimal;
  credit: Prisma.Decimal;
  periodDebit: Prisma.Decimal;
  periodCredit: Prisma.Decimal;
};

export function listLedgerTotals(schoolId: string, from: string, to: string) {
  return prisma.$queryRaw<LedgerTotals[]>`
    SELECT ledger.id, ledger.code, ledger.name, ledger."group",
           SUM(line.debit) AS debit,
           SUM(line.credit) AS credit,
           COALESCE(SUM(line.debit) FILTER (WHERE journal.posting_date >= ${from}), 0) AS "periodDebit",
           COALESCE(SUM(line.credit) FILTER (WHERE journal.posting_date >= ${from}), 0) AS "periodCredit"
    FROM accounting_journals journal
    JOIN accounting_lines line ON line.journal_id = journal.id AND line.school_id = journal.school_id
    JOIN accounting_ledgers ledger ON ledger.id = line.ledger_id AND ledger.school_id = journal.school_id
    WHERE journal.school_id = ${schoolId} AND journal.posting_date <= ${to}
    GROUP BY ledger.id, ledger.code, ledger.name, ledger."group"
    ORDER BY ledger.code
  `;
}
