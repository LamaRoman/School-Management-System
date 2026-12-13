UPDATE "accounting_ledgers" AS ledger
SET "group" = CASE
  WHEN ledger."group" = 'CURRENT_LIABILITIES' THEN 'SUNDRY_CREDITORS'::"LedgerGroup"
  ELSE 'SUNDRY_DEBTORS'::"LedgerGroup"
END
WHERE ledger.inventory_role IS NULL AND ledger.fee_role IS NULL AND ledger.fee_income_category_id IS NULL
  AND EXISTS (
    SELECT 1 FROM "stock_documents" invoice
    WHERE invoice.school_id = ledger.school_id AND invoice.party_ledger_id = ledger.id
      AND ((invoice.kind = 'PURCHASE' AND ledger."group" = 'CURRENT_LIABILITIES')
        OR (invoice.kind = 'SALE' AND ledger."group" = 'CURRENT_ASSETS'))
  );
