export const manualVoucherTypes = {
  PAYMENT: { label: "Payment Voucher", prefix: "PV" },
  RECEIPT: { label: "Receipt Voucher", prefix: "RV" },
  CONTRA: { label: "Contra Transfer", prefix: "CV" },
  JOURNAL: { label: "Manual Journal", prefix: "JV" },
};

export const stockVoucherTypes = {
  PURCHASE: { label: "Purchase Entry", prefix: "PI" },
  SALE: { label: "Sales Entry", prefix: "SI" },
  DEBIT_NOTE: { label: "Purchase Return", prefix: "DN" },
  CREDIT_NOTE: { label: "Sales Return", prefix: "CN" },
};

export const voucherTypes = { ...manualVoucherTypes, ...stockVoucherTypes };
export type VoucherKind = keyof typeof voucherTypes;

export function voucherReference(voucher: { kind: VoucherKind; number: number; fiscalRef?: string | null; feeReceiptNumber?: string | null }) {
  if (voucher.feeReceiptNumber) return voucher.feeReceiptNumber;
  if (voucher.fiscalRef) return voucher.fiscalRef;
  return `${voucherTypes[voucher.kind].prefix}-${String(voucher.number).padStart(6, "0")}`;
}

export function formatMoney(value: string) {
  const [whole, fractional = ""] = value.replace(/^-/, "").split(".");
  return `Rs ${BigInt(whole).toLocaleString("en-NP")}.${fractional.padEnd(2, "0")}`;
}

export function formatBalance(value: string) {
  const side = value === "0.00" ? "" : value.startsWith("-") ? " Cr" : " Dr";
  return formatMoney(value) + side;
}

export function signedMoney(value: string) {
  return (value.startsWith("-") ? "−" : "") + formatMoney(value);
}

export const errorMessage = (error: unknown) => error instanceof Error ? error.message : "Could not complete the request.";
