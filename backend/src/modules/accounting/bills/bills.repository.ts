import type { StockDocumentKind,VoucherKind } from "@prisma/client";
import { Prisma } from "@prisma/client";

export function listPartyBalances(tx: Prisma.TransactionClient, schoolId: string, asOf: string) {
  return tx.$queryRaw<{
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
}

export function findPartyLedger(tx: Prisma.TransactionClient, schoolId: string, ledgerId: string, side: "payable" | "receivable", asOf: string) {
  return tx.accountingLedger.findFirst({
    where: {
      schoolId, id: ledgerId,
      OR: [
        { group: side === "payable" ? "SUNDRY_CREDITORS" : "SUNDRY_DEBTORS" },
        { stockDocuments: { some: { kind: side === "payable" ? "PURCHASE" : "SALE", journal: { postingDate: { lte: asOf } } } } },
      ],
    },
    select: { id: true },
  });
}

export function listPartyActivity(tx: Prisma.TransactionClient, schoolId: string, ledgerId: string, asOf: string, cutoff: Prisma.Sql, limit: number) {
  return tx.$queryRaw<{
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
}
