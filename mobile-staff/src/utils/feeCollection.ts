// Native fee collection mirrors web's full-year ledger and calendar-ordered,
// whole-paisa allocation. Nothing is selected implicitly.
export interface FeeLedgerLine { categoryId: string; categoryName: string; amount: number; originalAmount?: number; paid: number }
export interface FeeMonth { month: string; monthIndex: number; totalDue: number; totalPaid: number; status: string; categories: FeeLedgerLine[] }
export interface FeeLedger { feeStartMonth: string; student: { id: string; name: string; rollNo?: number; className: string; section: string }; monthGrid: FeeMonth[]; fixedFees: (FeeLedgerLine & { dueMonth?: string })[]; recentPayments: { paymentDate: string; category: string; paidMonth?: string; amount: number; receiptNumber?: string; externalReceipt?: string }[] }
export interface PaymentItem { feeCategoryId: string; amount: number; paidMonth?: string }
export interface SelectedFeeGroup { key: string; label: string; balance: number; items: PaymentItem[] }
const paisa = (amount: number) => Math.round(amount * 100);
export const remainingFee = (amount: number, paid: number) => Math.max(0, paisa(amount) - paisa(paid)) / 100;
export const sumFeeAmounts = (items: readonly PaymentItem[]) => items.reduce((sum, item) => sum + paisa(item.amount), 0) / 100;
export const feeAmount = (amount: number) => amount.toLocaleString('en-NP', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export function feeGroups(ledger: FeeLedger): SelectedFeeGroup[] {
  const months = [...ledger.monthGrid].sort((a,b) => a.monthIndex - b.monthIndex).map(m => {
    const items = m.status === 'NOT_APPLICABLE' ? [] : m.categories.map(f => ({ feeCategoryId: f.categoryId, amount: remainingFee(f.amount,f.paid), paidMonth: m.month })).filter(f => f.amount > 0);
    return {key:`month:${m.month}`,label:m.month,balance:sumFeeAmounts(items),items};
  });
  const fixed = ledger.fixedFees.map(f => {const amount = remainingFee(f.amount,f.paid);return {key:`fixed:${f.categoryId}`,label:f.categoryName,balance:amount,items:amount>0?[{feeCategoryId:f.categoryId,amount}]:[]};});
  return [...months,...fixed];
}
export function selectPayment(groups: readonly SelectedFeeGroup[], selected: readonly string[], partial: string) {
  const chosen = groups.filter(g => selected.includes(g.key) && g.balance > 0);
  const available = chosen.flatMap(g => g.items);
  const balance = sumFeeAmounts(available);
  const entered = partial === '' ? balance : /^\d+(?:\.\d{1,2})?$/.test(partial) ? Number(partial) : NaN;
  const valid = Number.isFinite(entered) && entered > 0 && paisa(entered) <= paisa(balance);
  let left = valid ? paisa(entered) : 0;
  const items: PaymentItem[] = [];
  for (const item of available) {
    if (left <= 0) break;
    const amount = Math.min(left,paisa(item.amount));
    if (amount > 0) items.push({...item,amount:amount/100});
    left -= amount;
  }
  return { chosen, balance, total:valid?paisa(entered)/100:0, valid, items };
}
export function matchingReceipt(error: unknown): string | null {
  const r = (error as {response?:{status?:number;data?:{matchingReceipt?:unknown}}})?.response;
  return r?.status === 409 && typeof r.data?.matchingReceipt === 'string' ? r.data.matchingReceipt : null;
}
export function shouldReloadBalance(error: unknown): boolean {
  // Explicit server rejection: review fresh ledger. Network/unknown results keep
  // the exact draft and request key for a safe replay, not a second payment.
  const status = (error as { response?: {status?:number} })?.response?.status;
  return typeof status === 'number' && status >= 400 && status < 500;
}
