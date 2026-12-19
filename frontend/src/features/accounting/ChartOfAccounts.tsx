import { useState, type FormEvent } from "react";
import { Plus } from "lucide-react";
import { useConfirm } from "@/components/ui/ConfirmDialog";
import { api } from "@/lib/api";
import { errorMessage, formatBalance, formatMoney } from "./presentation";
import { groups, type Ledger } from "./ledgers";

export function ChartOfAccounts({ ledgers, onChange, onStatement, readOnly }: {
  ledgers: Ledger[]; onChange: () => Promise<unknown>; onStatement: (id: string) => void; readOnly: boolean;
}) {
  const [form, setForm] = useState<Ledger | "new" | null>(null);
  const confirm = useConfirm();
  const editing = form && form !== "new" ? form : null;
  const reclassificationGroups = [
    ["DIRECT_INCOME", "INDIRECT_INCOME", "DIRECT_EXPENSES", "INDIRECT_EXPENSES"],
    ["CURRENT_ASSETS", "SUNDRY_DEBTORS"],
    ["CURRENT_LIABILITIES", "SUNDRY_CREDITORS"],
  ];
  const compatible = editing ? reclassificationGroups.find(group => group.includes(editing.group)) : undefined;
  const groupChoices = Object.entries(groups).filter(([id]) => !editing?.hasPostings || id === editing.group || compatible?.includes(id));
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  async function write(action: () => Promise<unknown>, success: string) {
    setError("");
    setMessage("");
    setBusy(true);
    try {
      await action();
      await onChange();
      setMessage(success);
      setForm(null);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function saveLedger(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const fields = new FormData(event.currentTarget);
    const input = { code: fields.get("code"), name: fields.get("name"), group: fields.get("group") };
    if (!editing) {
      await write(() => api.post("/accounting/ledgers", input), "Ledger added.");
      return;
    }
    const confirmReclassification = Boolean(editing.hasPostings && input.group !== editing.group);
    if (confirmReclassification && !await confirm({
      title: "Change account group?",
      message: "Past reports will show this ledger in the new group. The amounts and dates on posted vouchers stay the same.",
      confirmLabel: "Change group",
      variant: "warning",
    })) return;
    await write(() => api.patch(`/accounting/ledgers/${editing.id}`, { ...input, confirmReclassification }), "Ledger updated.");
  }

  return (
    <section className="card overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 p-4 sm:p-5">
        <h2 className="text-lg font-bold text-primary">Ledgers</h2>
        {!readOnly && <div className="flex flex-wrap gap-2">
          {!["1000", "1010", "1100", "3000", "6100", "6150"].every(code => ledgers.some(ledger => ledger.code === code)) && <button type="button" disabled={busy}
            onClick={() => void write(() => api.post("/accounting/ledgers/starter", {}), "Starter chart created.")}
            className="btn-outline text-sm">Set up starter ledgers</button>}
          <button type="button" className="btn-primary text-sm" disabled={busy} onClick={() => setForm(form === "new" ? null : "new")}><Plus size={16} /> Add Ledger</button>
        </div>}
      </div>
      {form && !readOnly && (
        <form key={editing?.id ?? "new"} onSubmit={saveLedger} className="space-y-3 border-y border-slate-100 bg-slate-50 px-4 py-4 sm:px-5">
          {editing && <h3 className="font-semibold text-primary">Edit {editing.name}</h3>}
          <div className="grid items-end gap-3 sm:grid-cols-[1fr_2fr_2fr_auto]">
            <label className="text-sm text-primary">Code<input className="input mt-1 w-full" name="code" maxLength={16} defaultValue={editing?.code ?? ""} required /></label>
            <label className="text-sm text-primary">Ledger name<input className="input mt-1 w-full" name="name" maxLength={100} defaultValue={editing?.name ?? ""} autoFocus required /></label>
            <label className="text-sm text-primary">Account group<select className="input mt-1 w-full" name="group" required defaultValue={editing?.group ?? ""}>
              <option value="" disabled>Select a group</option>
              {groupChoices.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
            </select></label>
            <div className="flex gap-2">
              <button className="btn-primary text-sm" disabled={busy}>{editing ? "Save Changes" : "Save Ledger"}</button>
              <button type="button" className="btn-ghost text-sm" disabled={busy} onClick={() => setForm(null)}>Cancel</button>
            </div>
          </div>
        </form>
      )}
      {message && <p role="status" className="px-5 py-2 text-sm text-emerald-800">{message}</p>}
      {error && <p role="alert" className="px-5 py-2 text-sm text-red-700">{error}</p>}
      {ledgers.length === 0 ? (
        <p className="px-5 pb-5 text-sm text-slate-600">{readOnly ? "No ledgers have been set up." : "Set up the starter chart or add your own ledgers to begin posting."}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-100 text-left text-xs text-slate-700">
              <tr>{["Code", "Ledger", "Group", "Debits", "Credits", "Balance"].map(label => <th key={label} scope="col" className="whitespace-nowrap px-4 py-3">{label}</th>)}{!readOnly && <th scope="col"><span className="sr-only">Actions</span></th>}</tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {ledgers.map(ledger => (
                <tr key={ledger.id}>
                  <td className="px-4 py-3 text-slate-600">{ledger.code}</td>
                  <td className="whitespace-nowrap px-4 py-3">
                    <button type="button" className="font-semibold text-primary hover:underline" title="View ledger statement" onClick={() => onStatement(ledger.id)}>{ledger.name}</button>
                    {ledger.feeRole === "RECEIPTS_CLEARING" && <span className="block text-xs text-slate-600">Fees awaiting recognition, including advances</span>}
                  </td>
                  <td className="whitespace-nowrap px-4 py-3">{groups[ledger.group]}</td>
                  <td className="whitespace-nowrap px-4 py-3 tabular-nums">{formatMoney(ledger.debit)}</td>
                  <td className="whitespace-nowrap px-4 py-3 tabular-nums">{formatMoney(ledger.credit)}</td>
                  <td className="whitespace-nowrap px-4 py-3 font-semibold tabular-nums">
                    {formatBalance(ledger.balance)}
                  </td>
                  {!readOnly && <td className="px-4 py-3 text-right">
                    {ledger.canEdit && <button type="button" disabled={busy} aria-label={`Edit ${ledger.name}`}
                      className="text-sm font-medium text-blue-700 hover:underline" onClick={() => {
                        setError(""); setMessage(""); setForm(ledger);
                      }}>Edit</button>}
                  </td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
