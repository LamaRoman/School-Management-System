import { countReceipts, feeReceiptTiming, normalizeReceiptDate, receiptDateVariants, todayInNepalBS } from "../../modules/fees/payments/feeReceiptDate.service";

describe("fee receipt dates", () => {
  it("changes the accounting date at midnight in Nepal even when it is still the previous UTC day", () => {
    expect(todayInNepalBS(new Date("2026-10-02T18:14:59.999Z"))).toBe("2083/06/16");
    expect(todayInNepalBS(new Date("2026-10-02T18:15:00.000Z"))).toBe("2083/06/17");
  });

  it("finds older slash and hyphen dates with or without zero padding", () => {
    const variants = receiptDateVariants("2083/06/07");
    for (const date of ["2083/06/07", "2083/6/7", "2083-6-07", "2083-06-7"]) {
      expect(variants).toContain(date);
      expect(normalizeReceiptDate(date)).toBe("2083/06/07");
    }
    expect(variants).not.toContain("2083/06/17");
  });

  it("labels advances from the receipt date, including mixed payments and year boundaries", () => {
    const line = (paidMonth: string | null, paymentDate = "2083-2-18", yearBS = "2083") =>
      ({ paidMonth, paymentDate, academicYear: { yearBS } });
    expect(feeReceiptTiming([line("Kartik"), line("Mangsir"), line("Kartik")]))
      .toEqual({ advanceMonths: ["Kartik", "Mangsir"], feeTiming: "ADVANCE" });
    expect(feeReceiptTiming([line("Chaitra", "2083/01/04", "2082"), line("Baisakh", "2082/12/28"), line(null)]))
      .toEqual({ advanceMonths: ["Baisakh"], feeTiming: "MIXED" });
    expect(feeReceiptTiming([line("Jestha"), line("Mangsir", "2083/09/05")]))
      .toEqual({ advanceMonths: [], feeTiming: "REGULAR" });
  });

  it("counts a multi-line payment as one receipt and preserves separate legacy payments", () => {
    expect(countReceipts([
      { id: "first", receiptNumber: "RCP-TEST-000001" },
      { id: "second", receiptNumber: "RCP-TEST-000001" },
      { id: "third", receiptNumber: null },
      { id: "fourth", receiptNumber: null },
    ])).toBe(3);
  });
});
