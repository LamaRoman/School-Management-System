import { countReceipts, normalizeReceiptDate, receiptDateVariants, todayInNepalBS } from "../../services/feeReceiptDate.service";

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

  it("counts a multi-line payment as one receipt and preserves separate legacy payments", () => {
    expect(countReceipts([
      { id: "first", receiptNumber: "RCP-TEST-000001" },
      { id: "second", receiptNumber: "RCP-TEST-000001" },
      { id: "third", receiptNumber: null },
      { id: "fourth", receiptNumber: null },
    ])).toBe(3);
  });
});
