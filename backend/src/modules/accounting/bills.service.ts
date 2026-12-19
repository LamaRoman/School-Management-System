import { Prisma, StockDocumentKind, VoucherKind } from "@prisma/client";
import { AppError } from "../../errors/errorHandler";

type BillSide = "payable" | "receivable";
const zero = new Prisma.Decimal(0);

export async function billBalances(tx: Prisma.TransactionClient, schoolId: string, asOf: string) {
  const balances = await tx.$queryRaw<{
    id: string; code: string; name: string; kind: StockDocumentKind; balance: Prisma.Decimal;
  }[]>`
    WITH trade_parties AS (
      SELECT DISTINCT doc.party_ledger_id, doc.kind
      FROM stock_documents doc
      JOIN accounting_journals voucher ON voucher.id = doc.journal_id AND voucher.school_id = doc.school_id
      WHERE doc.school_id = ${schoolId} AND doc.kind IN ('PURCHASE', 'SALE') AND voucher.posting_date <= ${asOf}
      UNION
      SELECT ledger.id, CASE WHEN ledger."group" = 'SUNDRY_CREDITORS' THEN 'PURCHASE'::"StockDocumentKind" ELSE 'SALE'::"StockDocumentKind" END
      FROM accounting_ledgers ledger
      WHERE ledger.school_id = ${schoolId} AND ledger."group" IN ('SUNDRY_CREDITORS', 'SUNDRY_DEBTORS')
        AND EXISTS (
          SELECT 1 FROM accounting_lines line
          JOIN accounting_journals voucher ON voucher.id = line.journal_id AND voucher.school_id = line.school_id
          WHERE line.ledger_id = ledger.id AND line.school_id = ledger.school_id AND voucher.posting_date <= ${asOf}
        )
    ), posted_balances AS (
      SELECT line.ledger_id, SUM(line.debit - line.credit) AS balance
      FROM accounting_lines line
      JOIN accounting_journals voucher ON voucher.id = line.journal_id AND voucher.school_id = line.school_id
      WHERE line.school_id = ${schoolId} AND voucher.posting_date <= ${asOf}
        AND line.ledger_id IN (SELECT party_ledger_id FROM trade_parties)
      GROUP BY line.ledger_id
    )
    SELECT ledger.id, ledger.code, ledger.name, party.kind, COALESCE(posted.balance, 0) AS balance
    FROM trade_parties party
    JOIN accounting_ledgers ledger ON ledger.id = party.party_ledger_id AND ledger.school_id = ${schoolId}
    LEFT JOIN posted_balances posted ON posted.ledger_id = ledger.id
    ORDER BY ledger.name, ledger.code
  `;
  const summary = {
    payable: { totalDue: zero, totalCredit: zero, parties: [] as ReturnType<typeof displayParty>[] },
    receivable: { totalDue: zero, totalCredit: zero, parties: [] as ReturnType<typeof displayParty>[] },
  };

  function displayParty(party: typeof balances[number], due: Prisma.Decimal, credit: Prisma.Decimal) {
    return { id: party.id, code: party.code, name: party.name, due: due.toFixed(2), credit: credit.toFixed(2) };
  }

  for (const party of balances) {
    const side = party.kind === "PURCHASE" ? "payable" : "receivable";
    const balance = side === "payable" ? party.balance.negated() : party.balance;
    const due = Prisma.Decimal.max(balance, zero);
    const credit = Prisma.Decimal.max(balance.negated(), zero);
    summary[side].totalDue = summary[side].totalDue.plus(due);
    summary[side].totalCredit = summary[side].totalCredit.plus(credit);
    summary[side].parties.push(displayParty(party, due, credit));
  }
  return {
    payable: { ...summary.payable, totalDue: summary.payable.totalDue.toFixed(2), totalCredit: summary.payable.totalCredit.toFixed(2) },
    receivable: { ...summary.receivable, totalDue: summary.receivable.totalDue.toFixed(2), totalCredit: summary.receivable.totalCredit.toFixed(2) },
  };
}

export async function billPartyActivity(
  tx: Prisma.TransactionClient, schoolId: string, ledgerId: string, side: BillSide, asOf: string, before?: number,
) {
  const existing = await tx.accountingLedger.findFirst({
    where: {
      schoolId, id: ledgerId,
      OR: [
        { group: side === "payable" ? "SUNDRY_CREDITORS" : "SUNDRY_DEBTORS" },
        { stockDocuments: { some: { kind: side === "payable" ? "PURCHASE" : "SALE", journal: { postingDate: { lte: asOf } } } } },
      ],
    },
    select: { id: true },
  });
  if (!existing) throw new AppError("No matching party ledger was found.", 404);

  const limit = 20;
  const cutoff = before === undefined ? Prisma.empty : Prisma.sql`AND voucher.number < ${before}`;
  const activity = await tx.$queryRaw<{
    number: number; kind: VoucherKind; postingDate: string; narration: string; reference: string | null;
    feeReceiptNumber: string | null; balance: Prisma.Decimal;
  }[]>`
    SELECT voucher.number, voucher.fiscal_ref AS "fiscalRef", voucher.kind, voucher.posting_date AS "postingDate", voucher.narration,
      voucher.fee_receipt_number AS "feeReceiptNumber", invoice.external_ref AS reference,
      SUM(line.debit - line.credit) AS balance
    FROM accounting_lines line
    JOIN accounting_journals voucher ON voucher.id = line.journal_id AND voucher.school_id = line.school_id
    LEFT JOIN stock_documents invoice ON invoice.journal_id = voucher.id AND invoice.school_id = voucher.school_id
    WHERE line.school_id = ${schoolId} AND line.ledger_id = ${ledgerId} AND voucher.posting_date <= ${asOf}
      ${cutoff}
    GROUP BY voucher.id, invoice.external_ref
    ORDER BY voucher.number DESC
    LIMIT ${limit + 1}
  `;
  return {
    entries: activity.slice(0, limit).map(({ balance, ...entry }) => {
      const change = side === "payable" ? balance.negated() : balance;
      return { ...entry, increase: Prisma.Decimal.max(change, zero).toFixed(2), decrease: Prisma.Decimal.max(change.negated(), zero).toFixed(2) };
    }),
    nextBefore: activity.length > limit ? activity[limit - 1].number : null,
  };
}
