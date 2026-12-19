import { BS_MONTH_NAMES, getCurrentBSMonthName } from "@/lib/bsDate";

export function EffectiveMonthSelect({ value, onChange, disabled }: {
  value: string; onChange: (month: string) => void; disabled?: boolean;
}) {
  return (
    <div className="mb-4">
      <label className="label">
        Effective from
        <select className="input mt-1 max-w-xs" value={value} onChange={event => onChange(event.target.value)} disabled={disabled}>
          {BS_MONTH_NAMES.map(month => <option key={month}>{month}</option>)}
        </select>
      </label>
      <p className="mt-1 text-xs text-slate-600">Changes apply from this month until the next scheduled change. Earlier months keep their existing fees.</p>
      {BS_MONTH_NAMES.indexOf(value) < BS_MONTH_NAMES.indexOf(getCurrentBSMonthName()) &&
        <p className="mt-1 text-xs text-amber-800">You selected a past month. Saving can change balances from that month onward.</p>}
    </div>
  );
}
