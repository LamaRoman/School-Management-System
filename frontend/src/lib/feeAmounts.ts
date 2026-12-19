const feeAmountFormat = new Intl.NumberFormat("en-NP", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export function formatFeeAmount(amount: number) {
  return feeAmountFormat.format(amount);
}

// Values from the fee API are already priced in whole paisa.
function paisa(amount: number) {
  return Math.round(amount * 100);
}

export function sumFeeAmounts<T>(items: readonly T[], amount: (item: T) => number) {
  return items.reduce((sum, item) => sum + paisa(amount(item)), 0) / 100;
}

export function remainingFee(amount: number, paid: number) {
  return Math.max(0, paisa(amount) - paisa(paid)) / 100;
}

// The collection screen supplies calendar-ordered months followed by fixed fees.
export function allocateCollection<T extends { amount: number }>(selection: T[], total: number) {
  let left = paisa(total);
  const lines: T[] = [];
  for (const item of selection) {
    if (left <= 0) break;
    const amount = Math.min(left, paisa(item.amount));
    lines.push({ ...item, amount: amount / 100 });
    left -= amount;
  }
  return lines;
}
