import * as repository from "./bills.repository";
import { Prisma } from "@prisma/client";
import { NotFoundError } from "../../../errors/NotFoundError";

type BillSide = "payable" | "receivable";
const zero = new Prisma.Decimal(0);

export async function billBalances(tx: Prisma.TransactionClient, schoolId: string, asOf: string) {
  const balances = await repository.listPartyBalances(tx, schoolId, asOf);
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
  const existing = await repository.findPartyLedger(tx, schoolId, ledgerId, side, asOf);
  if (!existing) throw new NotFoundError("No matching party ledger was found.");

  const limit = 20;
  const cutoff = before === undefined ? Prisma.empty : Prisma.sql`AND voucher.number < ${before}`;
  const activity = await repository.listPartyActivity(tx, schoolId, ledgerId, asOf, cutoff, limit);
  return {
    entries: activity.slice(0, limit).map(({ balance, ...entry }) => {
      const change = side === "payable" ? balance.negated() : balance;
      return { ...entry, increase: Prisma.Decimal.max(change, zero).toFixed(2), decrease: Prisma.Decimal.max(change.negated(), zero).toFixed(2) };
    }),
    nextBefore: activity.length > limit ? activity[limit - 1].number : null,
  };
}
