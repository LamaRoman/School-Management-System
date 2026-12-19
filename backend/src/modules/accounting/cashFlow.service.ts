import * as repository from "./cashFlow.repository";
import { Prisma } from "@prisma/client";

const sections = ["operating", "investing", "financing", "openingEntries", "unclassified"] as const;
export async function cashFlowStatement(schoolId: string, from: string, to: string) {
  // Group earlier cash postings into the opening balance and keep in-period
  // vouchers separate in the same database snapshot.
  const movements = await repository.listCashMovements(schoolId, from, to);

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
