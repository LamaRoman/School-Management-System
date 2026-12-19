import NepaliDate from "nepali-date-converter";
import { nepaliMonths } from "../billing/feeObligations.service";

const nepalCalendar = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Kathmandu",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

export function todayInNepalBS(now = new Date()): string {
  const [year, month, day] = nepalCalendar.format(now).split("-").map(Number);
  return new NepaliDate(new Date(year, month - 1, day, 12)).format("YYYY/MM/DD");
}

export function normalizeReceiptDate(value: string): string {
  const match = /^(\d{4})([/\-])(\d{1,2})\2(\d{1,2})$/.exec(value.trim());
  if (!match) return value;
  const [, year, , month, day] = match;
  return `${year}/${month.padStart(2, "0")}/${day.padStart(2, "0")}`;
}

export function receiptDateVariants(value: string): string[] {
  const normalized = normalizeReceiptDate(value);
  if (!/^\d{4}\/\d{2}\/\d{2}$/.test(normalized)) return [value];
  const [year, month, day] = normalized.split("/");
  const variants = new Set([value]);
  for (const separator of ["/", "-"]) {
    for (const m of [month, String(Number(month))]) {
      for (const d of [day, String(Number(day))]) {
        variants.add([year, m, d].join(separator));
      }
    }
  }
  return [...variants];
}

export function countReceipts(payments: { id: string; receiptNumber: string | null }[]): number {
  return new Set(payments.map(({ id, receiptNumber }) => receiptNumber ? `receipt:${receiptNumber}` : `payment:${id}`)).size;
}

type DatedFeeLine = { paidMonth: string | null; paymentDate: string; academicYear: { yearBS: string } };

export function feeReceiptTiming(items: DatedFeeLine[]) {
  const advanceMonths = new Set<string>();
  let advanceCount = 0;
  for (const { paidMonth, paymentDate, academicYear } of items) {
    if (!paidMonth || !/^\d{4}$/.test(academicYear.yearBS)) continue;
    const billingMonth = nepaliMonths.indexOf(paidMonth) + 1;
    const date = /^([0-9]{4})\/(0[1-9]|1[0-2])\/[0-9]{2}$/.exec(normalizeReceiptDate(paymentDate));
    if (!date || !billingMonth) continue;
    if (Number(academicYear.yearBS) * 12 + billingMonth > Number(date[1]) * 12 + Number(date[2])) {
      advanceCount++;
      advanceMonths.add(paidMonth);
    }
  }
  return {
    advanceMonths: [...advanceMonths],
    feeTiming: advanceCount === 0 ? "REGULAR" : advanceCount === items.length ? "ADVANCE" : "MIXED",
  };
}
