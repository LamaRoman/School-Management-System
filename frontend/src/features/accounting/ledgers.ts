export const groups = {
  CASH_IN_HAND: "Cash-in-Hand",
  BANK_ACCOUNTS: "Bank Accounts",
  CURRENT_ASSETS: "Current Assets",
  SUNDRY_DEBTORS: "Sundry Debtors",
  FIXED_ASSETS: "Fixed Assets",
  CURRENT_LIABILITIES: "Current Liabilities",
  SUNDRY_CREDITORS: "Sundry Creditors",
  DUTIES_AND_TAXES: "Duties and Taxes",
  CAPITAL_ACCOUNT: "Capital Account",
  DIRECT_INCOME: "Direct Income",
  INDIRECT_INCOME: "Indirect Income",
  DIRECT_EXPENSES: "Direct Expenses",
  INDIRECT_EXPENSES: "Indirect Expenses",
};

export type Group = keyof typeof groups;

export interface Ledger {
  id: string;
  code: string;
  name: string;
  group: Group;
  debit: string;
  credit: string;
  balance: string;
  managedByStock: boolean;
  canEdit?: boolean;
  hasPostings?: boolean;
  feeRole?: string | null;
}

export const isLiquid = (ledger: Ledger) => ledger.group === "CASH_IN_HAND" || ledger.group === "BANK_ACCOUNTS";
