"use client";

import { useState } from "react";
import { ChevronDown, Search } from "lucide-react";
import useSWR from "swr";
import BSDatePicker from "@/components/ui/BSDatePicker";
import { formatBSDateLong, getTodayBS } from "@/lib/bsDate";
import { formatMoney, voucherReference, voucherTypes, type VoucherKind } from "./presentation";

type Side = "payable" | "receivable";
interface Party {
  id: string;
  code: string;
  name: string;
  due: string;
  credit: string;
}
type BillsData = Record<Side, { totalDue: string; totalCredit: string; parties: Party[] }>;

interface Activity {
  entries: {
    number: number; kind: VoucherKind; feeReceiptNumber: string | null; postingDate: string;
    narration: string; reference: string | null; increase: string; decrease: string;
  }[];
  nextBefore: number | null;
}

const sides = {
  payable: { title: "Bills Payable", party: "Supplier", due: "To pay", credit: "Supplier advance or credit" },
  receivable: { title: "Bills Receivable", party: "Customer", due: "To collect", credit: "Customer advance or credit" },
} as const;

function BillActivity({ party, side, asOf }: { party: Party; side: Side; asOf: string }) {
  const [history, setHistory] = useState<number[]>([]);
  const before = history.at(-1);
  const params = new URLSearchParams({ ledgerId: party.id, side, asOf, ...(before ? { before: String(before) } : {}) });
  const { data, error, mutate } = useSWR<Activity>(`/accounting/bills/activity?${params}`);
  if (error) return <p role="alert" className="text-sm text-red-700">Could not load activity. <button type="button" className="underline" onClick={() => void mutate()}>Retry</button></p>;
  if (!data) return <p role="status" className="text-sm text-slate-600">Loading activity…</p>;

  return (
    <div className="space-y-2">
      <div className="overflow-x-auto">
        <table aria-label={`Activity for ${party.name}`} className="w-full text-sm">
          <thead className="border-b border-slate-200 text-left text-xs text-slate-700">
            <tr>{["Date", "Voucher", "Reference or narration", "Increase", "Decrease"].map(label =>
              <th key={label} scope="col" className="whitespace-nowrap px-2 py-2">{label}</th>,
            )}</tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {data.entries.map(entry => (
              <tr key={entry.number}>
                <td className="whitespace-nowrap px-2 py-2">{formatBSDateLong(entry.postingDate)}</td>
                <td className="whitespace-nowrap px-2 py-2">
                  <span className="block font-medium text-primary">{voucherReference(entry)}</span>
                  <span className="text-xs text-slate-600">{voucherTypes[entry.kind].label}</span>
                </td>
                <td className="min-w-32 px-2 py-2">{entry.reference || entry.narration}</td>
                <td className="whitespace-nowrap px-2 py-2 tabular-nums">{entry.increase === "0.00" ? "—" : formatMoney(entry.increase)}</td>
                <td className="whitespace-nowrap px-2 py-2 tabular-nums">{entry.decrease === "0.00" ? "—" : formatMoney(entry.decrease)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {(history.length > 0 || data.nextBefore) && <div className="flex justify-end gap-2">
        <button type="button" className="btn-outline text-xs" disabled={!history.length} onClick={() => setHistory(history.slice(0, -1))}>Newer</button>
        <button type="button" className="btn-outline text-xs" disabled={!data.nextBefore} onClick={() => {
          if (data.nextBefore) setHistory([...history, data.nextBefore]);
        }}>Older</button>
      </div>}
    </div>
  );
}

export function Bills({ initialSide = "payable" }: { initialSide?: Side }) {
  const [asOf, setAsOf] = useState(getTodayBS);
  const [side, setSide] = useState<Side>(initialSide);
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const { data, error, mutate } = useSWR<BillsData>(asOf ? `/accounting/bills?asOf=${encodeURIComponent(asOf)}` : null);
  const group = data?.[side];
  const { party, due, credit } = sides[side];
  const keyword = search.trim().toLowerCase();
  const toggleParty = (id: string) => setSelected(current => current === id ? null : id);
  const shown = group?.parties.filter(entry => `${entry.name} ${entry.code}`.toLowerCase().includes(keyword)) ?? [];

  return (
    <section className="card space-y-4 p-4 sm:p-5" aria-labelledby="bills-title">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <h2 id="bills-title" className="text-lg font-bold text-primary">Bills Payable &amp; Receivable</h2>
        <BSDatePicker label="As of (BS)" value={asOf} onChange={date => { setAsOf(date); setSelected(null); }} />
      </header>

      {error ? <p role="alert" className="text-sm text-red-700">Could not load bills. <button type="button" className="underline" onClick={() => void mutate()}>Retry</button></p>
        : !data ? <p role="status" className="text-sm text-slate-600">{asOf ? "Loading bills…" : "Choose a report date."}</p>
        : <>
          <div className="grid max-w-2xl grid-cols-1 gap-2 sm:grid-cols-2">
            {(["payable", "receivable"] as const).map(key => (
              <button key={key} type="button" aria-pressed={key === side}
                onClick={() => { setSide(key); setSelected(null); setSearch(""); }}
                className={`space-y-1 rounded-lg border p-3 text-left ${key === side ? "border-primary bg-slate-100" : "border-slate-200 hover:bg-slate-50"}`}>
                <span className="block text-sm font-medium text-slate-700">{sides[key].title}</span>
                <strong className="block text-lg tabular-nums text-primary">{formatMoney(data[key].totalDue)}</strong>
              </button>
            ))}
          </div>
          <p className="text-sm text-slate-600">Balances by {party.toLowerCase()} reflect posted entries, returns, and payments.</p>
          {group && group.totalCredit !== "0.00" && <p className="text-sm text-slate-600">
            {side === "payable" ? "Supplier advances or credits" : "Customer advances or credits"} <strong className="ml-1 text-primary">{formatMoney(group.totalCredit)}</strong>
          </p>}
          {Boolean(group?.parties.length) && <label className="relative block max-w-xs text-sm font-medium text-primary">
            Find {party.toLowerCase()}
            <Search aria-hidden size={15} className="pointer-events-none absolute bottom-3 left-3 text-slate-500" />
            <input className="input mt-1 w-full pl-8" type="search" value={search} onChange={event => setSearch(event.target.value)} />
          </label>}
          {shown.length ? (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 text-left text-xs text-slate-700"><tr>
                  <th scope="col" className="px-3 py-2">{party}</th>
                  <th scope="col" className="whitespace-nowrap px-3 py-2 text-right">{due}</th>
                  <th scope="col" className="whitespace-nowrap px-3 py-2 text-right">{credit}</th>
                </tr></thead>
                {shown.map(entry => <tbody key={entry.id} className="border-b border-slate-100">
                  <tr onClick={() => toggleParty(entry.id)}
                    className={`cursor-pointer hover:bg-teal-50/60 ${selected === entry.id ? "bg-teal-50/60" : ""}`}>
                    <td className="px-3 py-2.5">
                      <button type="button" aria-expanded={selected === entry.id} onClick={event => { event.stopPropagation(); toggleParty(entry.id); }}
                        className="inline-flex items-center gap-1.5 font-medium text-primary hover:underline">
                        <ChevronDown size={15} aria-hidden className={selected === entry.id ? "rotate-180" : ""} />
                        {entry.name} <span className="text-xs font-normal text-slate-500">{entry.code}</span>
                      </button>
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-right font-semibold tabular-nums">{formatMoney(entry.due)}</td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums">{entry.credit === "0.00" ? "—" : formatMoney(entry.credit)}</td>
                  </tr>
                  {selected === entry.id && <tr><td colSpan={3} className="bg-slate-50/70 p-3">
                    <BillActivity key={`${side}-${entry.id}-${asOf}`} party={entry} side={side} asOf={asOf} />
                  </td></tr>}
                </tbody>)}
              </table>
            </div>
          ) : <p className="text-sm text-slate-600">
            {group?.parties.length ? `No ${party.toLowerCase()} matches.` : `No posted ${side === "payable" ? "purchase" : "sales"} entries as of this date.`}
          </p>}
        </>}
    </section>
  );
}
