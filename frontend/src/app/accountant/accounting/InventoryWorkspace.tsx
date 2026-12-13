"use client";

import { useRef, useState, type FormEvent } from "react";
import { ArrowLeft, PackagePlus, Plus, RotateCcw, Search, Trash2 } from "lucide-react";
import useSWR, { useSWRConfig } from "swr";
import BSDatePicker from "@/components/ui/BSDatePicker";
import { api } from "@/lib/api";
import { formatBSDateLong, getTodayBS } from "@/lib/bsDate";
import { stockVoucherTypes as documentTypes, voucherReference } from "./presentation";

type Kind = "PURCHASE" | "SALE" | "DEBIT_NOTE" | "CREDIT_NOTE";
type Workspace = "stock" | "purchases" | "sales";

interface Category { id: string; name: string }
interface Group { id: string; name: string; categories: Category[] }
interface Item {
  id: string; code: string; name: string; unit: string | null; quantity: string; stockValue: string; canSetOpening: boolean;
  group: Pick<Group, "id" | "name"> | null;
  category: (Category & { group: Pick<Group, "id" | "name"> }) | null;
}
interface Catalog { groups: Group[]; items: Item[] }
interface PartyLedger { id: string; name: string; group: string; managedByStock: boolean; feeRole?: string | null }
interface InvoiceLine {
  id: string; quantity: string; unitPrice: string; amount: string; cost: string; vatAmount: string; vatRate?: string | null;
  item: Pick<Item, "id" | "code" | "name" | "unit">;
  returns: { quantity: string }[];
}
interface Document {
  id: string; kind: Kind; total: string; vatAmount: string; externalRef: string | null;
  partyLedger: { name: string };
  journal: { number: number; postingDate: string; narration: string };
  original: { id: string; kind: Kind; journal: { number: number } } | null;
  lines: InvoiceLine[];
}
interface DocumentPage { documents: Document[]; nextBefore: number | null }

const voucherName = (kind: Kind, number: number) => voucherReference({ kind, number });

function minorUnits(value: string, decimals: number) {
  const [whole, fraction = ""] = value.split(".");
  return BigInt(whole) * BigInt(10 ** decimals) + BigInt(fraction.padEnd(decimals, "0"));
}

function displayUnits(value: bigint, decimals: number, trim = false) {
  const scale = BigInt(10 ** decimals);
  const whole = (value / scale).toLocaleString("en-NP");
  const fraction = String(value % scale).padStart(decimals, "0");
  const displayFraction = trim ? fraction.replace(/0+$/, "") : fraction;
  return displayFraction ? `${whole}.${displayFraction}` : whole;
}

const amount = (value: string) => `Rs ${displayUnits(minorUnits(value, 2), 2)}`;
const availableReturn = (line: InvoiceLine) => line.returns.reduce(
  (remaining, returned) => remaining - minorUnits(returned.quantity, 3), minorUnits(line.quantity, 3),
);
const errorMessage = (error: unknown) => error instanceof Error ? error.message : "Could not complete the request.";
const inputClass = "input mt-1 w-full";
const nameClass = "text-sm font-medium text-primary";

function OpeningStockFields() {
  return (
    <fieldset className="space-y-2 rounded-lg border border-slate-200 p-3">
      <legend className="px-1 text-sm font-semibold text-primary">Opening stock</legend>
      <p className="text-xs text-slate-600">For items you already have on hand. Enter the quantity and what each unit cost.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className={nameClass}>Quantity on hand
          <input name="openingQuantity" className={inputClass} type="number" min="0.001" step="0.001" required placeholder="e.g. 500" />
        </label>
        <label className={nameClass}>Cost per unit (Rs)
          <input name="openingUnitCost" className={inputClass} type="number" min="0" step="0.01" required placeholder="e.g. 300.00" />
        </label>
      </div>
    </fieldset>
  );
}

function OpeningStockForm({ item, onChange, onClose }: {
  item: Item; onChange: () => Promise<unknown>; onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const fields = new FormData(event.currentTarget);
    setBusy(true);
    setError("");
    try {
      await api.post(`/inventory/items/${encodeURIComponent(item.id)}/opening-stock`, {
        unit: fields.get("unit"), quantity: fields.get("openingQuantity"), unitCost: fields.get("openingUnitCost"),
      });
      await onChange();
      onClose();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={save} className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-4">
      <h3 className="font-semibold text-primary">Opening stock for {item.name}</h3>
      <label className={`${nameClass} block max-w-xs`}>Unit of measure
        <input name="unit" className={inputClass} required maxLength={20} defaultValue={item.unit ?? ""} placeholder="e.g. piece or pair" />
      </label>
      <OpeningStockFields />
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      <div className="flex gap-2">
        <button className="btn-primary text-sm" disabled={busy}>Save opening stock</button>
        <button type="button" className="btn-outline text-sm" disabled={busy} onClick={onClose}>Cancel</button>
      </div>
    </form>
  );
}

function CatalogForm({ mode, groups, item, onChange, onClose }: {
  mode: "groups" | "categories" | "items"; groups: Group[]; item?: Item;
  onChange: () => Promise<unknown>; onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [itemGroup, setItemGroup] = useState(item?.group?.id ?? "");
  const [itemCategory, setItemCategory] = useState(item?.category?.id ?? "");
  const isItem = mode === "items";
  const label = mode === "groups" ? "Stock Group" : isItem ? "Stock Item" : "Category";

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const fields = Object.fromEntries(new FormData(event.currentTarget));
      const classification = { groupId: itemGroup || null, categoryId: itemCategory || null };
      if (item) await api.patch(`/inventory/items/${encodeURIComponent(item.id)}`, { name: fields.name, ...classification });
      else if (isItem) await api.post("/inventory/items", { ...fields, ...classification });
      else await api.post(`/inventory/${mode}`, fields);
      await onChange();
      onClose();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={save} className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-4">
      <h3 className="font-semibold text-primary">{item ? `Edit ${item.name}` : `Add ${label}`}</h3>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {mode === "categories" && <label className={nameClass}>Stock group<select name="groupId" className={inputClass} required defaultValue="">
          <option value="">Choose a group</option>
          {groups.map(group => <option key={group.id} value={group.id}>{group.name}</option>)}
        </select></label>}
        {!item && isItem && <label className={nameClass}>Item code<input name="code" className={inputClass} required maxLength={20} /></label>}
        <label className={nameClass}>{label} name
          <input name="name" className={inputClass} defaultValue={item?.name ?? ""} autoFocus={Boolean(item)} required maxLength={100} />
        </label>
        {isItem && <>
          <label className={nameClass}>Group (optional)
            <select className={inputClass} value={itemGroup} onChange={event => {
              setItemGroup(event.target.value);
              setItemCategory("");
            }}>
              <option value="">No group</option>
              {groups.map(group => <option key={group.id} value={group.id}>{group.name}</option>)}
            </select>
          </label>
          <label className={nameClass}>Category (optional)
            <select className={inputClass} value={itemCategory} onChange={event => {
              const category = event.target.value;
              setItemCategory(category);
              if (category) setItemGroup(groups.find(group => group.categories.some(entry => entry.id === category))?.id ?? "");
            }}>
              <option value="">No category</option>
              {groups.filter(group => (!itemGroup || group.id === itemGroup) && group.categories.length > 0).map(group => (
                <optgroup key={group.id} label={group.name}>
                  {group.categories.map(category => <option key={category.id} value={category.id}>{category.name}</option>)}
                </optgroup>
              ))}
            </select>
          </label>
        </>}
      </div>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      <div className="flex gap-2">
        <button className="btn-primary text-sm" disabled={busy}>{item ? "Save Changes" : `Save ${label}`}</button>
        <button type="button" className="btn-outline text-sm" onClick={onClose} disabled={busy}>Cancel</button>
      </div>
    </form>
  );
}

function StockCatalog({ catalog, onChange, readOnly }: { catalog: Catalog; onChange: () => Promise<unknown>; readOnly: boolean }) {
  const [mode, setMode] = useState<{ type: "groups" | "categories" | "items"; item?: Item } | { type: "opening"; item: Item }>();
  const [groupId, setGroupId] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [search, setSearch] = useState("");
  const categories = catalog.groups.filter(group => !groupId || group.id === groupId).flatMap(group => group.categories);
  const shown = catalog.items.filter(item =>
    (!groupId || (groupId === "ungrouped" ? !item.group : item.group?.id === groupId))
    && (!categoryId || (categoryId === "uncategorized" ? !item.category : item.category?.id === categoryId))
    && `${item.code} ${item.name}`.toLowerCase().includes(search.trim().toLowerCase()),
  );

  return (
    <section className="card space-y-4 p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-bold text-primary">Stock Items</h2>
        {!readOnly && <div className="flex flex-wrap gap-2">
          <button className="btn-outline text-sm" onClick={() => setMode({ type: "groups" })}><Plus size={15} /> Add Group</button>
          <button className="btn-outline text-sm" disabled={!catalog.groups.length} onClick={() => setMode({ type: "categories" })}><Plus size={15} /> Add Category</button>
          <button className="btn-primary text-sm" onClick={() => setMode({ type: "items" })}><PackagePlus size={15} /> Add Item</button>
        </div>}
      </div>
      {!readOnly && mode && (mode.type === "opening"
        ? <OpeningStockForm key={mode.item.id} item={mode.item} onChange={onChange} onClose={() => setMode(current => current === mode ? undefined : current)} />
        : <CatalogForm key={mode.item?.id ?? mode.type} mode={mode.type} item={mode.item} groups={catalog.groups}
          onChange={onChange} onClose={() => setMode(current => current === mode ? undefined : current)} />)}
      {(catalog.items.length > 0 || catalog.groups.length > 0) && (
        <div className="grid gap-3 sm:grid-cols-3">
          <label className={nameClass}>Find item<input type="search" value={search} className={inputClass} onChange={event => setSearch(event.target.value)} /></label>
          <label className={nameClass}>Group<select className={inputClass} value={groupId} onChange={event => { setGroupId(event.target.value); setCategoryId(""); }}>
            <option value="">All groups</option><option value="ungrouped">Ungrouped</option>{catalog.groups.map(group => <option key={group.id} value={group.id}>{group.name}</option>)}
          </select></label>
          <label className={nameClass}>Category<select className={inputClass} value={categoryId} onChange={event => setCategoryId(event.target.value)}>
            <option value="">All categories</option><option value="uncategorized">Uncategorized</option>{categories.map(category => <option key={category.id} value={category.id}>{category.name}</option>)}
          </select></label>
        </div>
      )}
      {shown.length ? (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-100 text-left text-xs text-slate-700"><tr>
              {["Code", "Stock item", "Group", "Category", "On hand", "Unit", "Stock value"].map(label => <th key={label} scope="col" className="whitespace-nowrap px-3 py-2.5">{label}</th>)}
              {!readOnly && <th scope="col"><span className="sr-only">Actions</span></th>}
            </tr></thead>
            <tbody className="divide-y divide-slate-100">
              {shown.map(item => (
                <tr key={item.id}>
                  <td className="px-3 py-2.5">{item.code}</td><td className="px-3 py-2.5 font-semibold text-primary">{item.name}</td>
                  <td className="px-3 py-2.5">{item.group?.name ?? "Ungrouped"}</td><td className="px-3 py-2.5">{item.category?.name ?? "Uncategorized"}</td>
                  <td className="whitespace-nowrap px-3 py-2.5 tabular-nums">{displayUnits(minorUnits(item.quantity, 3), 3, true)}</td>
                  <td className="whitespace-nowrap px-3 py-2.5">{item.unit ?? "—"}</td>
                  <td className="whitespace-nowrap px-3 py-2.5 tabular-nums">{amount(item.stockValue)}</td>
                  {!readOnly && <td className="space-x-3 whitespace-nowrap px-3 py-2.5 text-right">
                    {item.canSetOpening && <button type="button" className="text-sm font-medium text-blue-700 hover:underline"
                      aria-label={`Set opening stock for ${item.name}`} onClick={() => setMode({ type: "opening", item })}>Opening stock</button>}
                    <button type="button" className="text-sm font-medium text-blue-700 hover:underline"
                      aria-label={`Edit ${item.name}`} onClick={() => setMode({ type: "items", item })}>Edit</button>
                  </td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <p className="text-sm text-slate-600">{catalog.items.length ? "No stock items match these filters." : "No stock items yet."}</p>}
    </section>
  );
}

interface DraftItem { key: number; itemId: string; quantity: string; unitPrice: string; vat: string; unit: string }

function VoucherForm({ kind, catalog, ledgers, original, onPost, onClose }: {
  kind: Kind; catalog: Catalog; ledgers: PartyLedger[]; original?: Document;
  onPost: (document: Document) => void; onClose: () => void;
}) {
  const [date, setDate] = useState(getTodayBS);
  const [narration, setNarration] = useState("");
  const [reference, setReference] = useState("");
  const [party, setParty] = useState("");
  const [addingParty, setAddingParty] = useState(false);
  const [partyName, setPartyName] = useState("");
  const [partySaving, setPartySaving] = useState(false);
  const [partyError, setPartyError] = useState("");
  const [createdParty, setCreatedParty] = useState<PartyLedger>();
  const { mutate } = useSWRConfig();
  const [includeVAT, setIncludeVAT] = useState(false);
  const purchase = kind === "PURCHASE";
  const [items, setItems] = useState<DraftItem[]>([{ key: 0, itemId: "", quantity: "", unitPrice: "", vat: "", unit: "" }]);
  const [returns, setReturns] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const nextKey = useRef(1);
  const retry = useRef<{ fingerprint: string; key: string } | null>(null);
  const partyLabel = purchase ? "Supplier" : "Customer";
  const partyGroup = purchase ? "SUNDRY_CREDITORS" : "SUNDRY_DEBTORS";
  const legacyGroup = purchase ? "CURRENT_LIABILITIES" : "CURRENT_ASSETS";
  const partyLedgers = ledgers.filter(ledger => !ledger.managedByStock && !ledger.feeRole
    && (ledger.group === partyGroup || ledger.group === legacyGroup));
  if (createdParty && !partyLedgers.some(ledger => ledger.id === createdParty.id)) partyLedgers.push(createdParty);
  const hasSetup = original || (partyLedgers.length && catalog.items.length);

  async function saveParty() {
    if (!partyName.trim() || partySaving || busy || original) return;
    setPartyError("");
    setPartySaving(true);
    try {
      const ledger = await api.post<Omit<PartyLedger, "managedByStock">>("/inventory/parties", { kind, name: partyName.trim() });
      setCreatedParty({ ...ledger, managedByStock: false });
      setParty(ledger.id);
      setAddingParty(false);
      setPartyName("");
    } catch (cause) {
      setPartyError(errorMessage(cause));
    } finally {
      setPartySaving(false);
      void mutate("/accounting/ledgers");
    }
  }
  let subtotalPaisa = BigInt(0);
  let vatPaisa = BigInt(0);
  for (const item of items) {
    if (!/^\d{1,9}(?:\.\d{1,3})?$/.test(item.quantity) || !/^\d{1,11}(?:\.\d{1,2})?$/.test(item.unitPrice)) continue;
    const line = (minorUnits(item.quantity, 3) * minorUnits(item.unitPrice, 2) + BigInt(500)) / BigInt(1000);
    subtotalPaisa += line;
    if (!includeVAT || !/^\d{1,3}(?:\.\d{1,2})?$/.test(item.vat)) continue;
    const vat = minorUnits(item.vat, 2);
    vatPaisa += (line * vat + BigInt(5000)) / BigInt(10000);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || addingParty || partySaving) return;
    setError("");
    if (original && !Object.values(returns).some(value => value && Number(value) > 0)) {
      setError("Enter a return quantity for at least one invoice line.");
      return;
    }
    const header = { kind, postingDate: date, externalRef: reference, narration };
    const payload = original ? {
      ...header, originalId: original.id, lines: original.lines.flatMap(line => {
        const quantity = returns[line.id];
        return quantity && Number(quantity) > 0 ? [{ originalLineId: line.id, quantity }] : [];
      }),
    } : {
      ...header, partyLedgerId: party, lines: items.map(({ itemId, quantity, unitPrice, vat, unit }) => ({
        itemId, quantity, unitPrice,
        ...(purchase && unit.trim() ? { unit: unit.trim() } : {}),
        ...(includeVAT && vat && Number(vat) > 0 ? { vatRate: vat } : {}),
      })),
    };
    const fingerprint = JSON.stringify(payload);
    if (retry.current?.fingerprint !== fingerprint) retry.current = { fingerprint, key: crypto.randomUUID() };
    setBusy(true);
    try {
      const carriesVAT = original ? minorUnits(original.vatAmount ?? "0", 2) > BigInt(0) : includeVAT;
      // A backend that predates VAT must reject this request instead of ignoring the tax fields.
      const path = carriesVAT ? "/inventory/documents/with-vat" : "/inventory/documents";
      const document = await api.post<Document>(path, { ...payload, requestKey: retry.current.key });
      onPost(document);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="card space-y-4 p-4 sm:p-5" onSubmit={submit}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold text-primary">New {documentTypes[kind].label}</h2>
        <button type="button" onClick={onClose} className="btn-outline text-sm" disabled={busy || partySaving}><ArrowLeft size={15} /> Back</button>
      </div>
      {original ? (
        <p className="rounded-lg bg-slate-100 p-3 text-sm text-primary">
          Original {voucherName(original.kind, original.journal.number)} · {original.partyLedger.name} · {formatBSDateLong(original.journal.postingDate)}
        </p>
      ) : (
        <p className="text-sm text-slate-600">
          {kind === "PURCHASE" ? "Record a supplier invoice on credit." : "Record a customer invoice on credit."}
          {!catalog.items.length && " Create a stock item in the Stock tab first."}
        </p>
      )}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <BSDatePicker label="Posting date (BS)" value={date} onChange={setDate} required />
        {!original && <div>
          <div className="flex items-baseline justify-between gap-2">
            <label htmlFor="invoice-party" className={nameClass}>{partyLabel}</label>
            <button type="button" className="text-sm font-medium text-blue-700 hover:underline"
              aria-expanded={addingParty} aria-controls="new-invoice-party" disabled={busy || partySaving}
              onClick={() => { setAddingParty(!addingParty); setPartyName(""); setPartyError(""); }}>Add {partyLabel}</button>
          </div>
          <select id="invoice-party" className={inputClass} value={party} onChange={event => setParty(event.target.value)} required>
            <option value="">Choose a {partyLabel.toLowerCase()}</option>
            {partyLedgers.some(ledger => ledger.group === partyGroup) && (
              <optgroup label={purchase ? "Sundry Creditors" : "Sundry Debtors"}>
                {partyLedgers.filter(ledger => ledger.group === partyGroup).map(ledger => <option key={ledger.id} value={ledger.id}>{ledger.name}</option>)}
              </optgroup>
            )}
            {partyLedgers.some(ledger => ledger.group === legacyGroup) && (
              <optgroup label={purchase ? "Other Current Liabilities" : "Other Current Assets"}>
                {partyLedgers.filter(ledger => ledger.group === legacyGroup).map(ledger => <option key={ledger.id} value={ledger.id}>{ledger.name}</option>)}
              </optgroup>
            )}
          </select>
        </div>}
        <label className={nameClass}>External reference (optional)<input maxLength={100} className={inputClass} value={reference} onChange={event => setReference(event.target.value)} /></label>
      </div>
      {addingParty && <fieldset id="new-invoice-party" className="rounded-lg border border-slate-200 bg-slate-50 p-3">
        <legend className="px-1 text-sm font-semibold text-primary">{purchase ? "Sundry Creditors" : "Sundry Debtors"}</legend>
        <div className="flex flex-wrap items-end gap-2">
          <label className={`${nameClass} min-w-48 flex-1`}>{partyLabel} name
            <input className={inputClass} value={partyName} maxLength={100} autoFocus disabled={partySaving}
              onChange={event => setPartyName(event.target.value)}
              onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); void saveParty(); } }} />
          </label>
          <button type="button" className="btn-primary text-sm" disabled={partySaving || !partyName.trim()} onClick={() => void saveParty()}>
            {partySaving ? "Saving…" : `Save ${partyLabel}`}
          </button>
          <button type="button" className="btn-ghost text-sm" disabled={partySaving} onClick={() => setAddingParty(false)}>Cancel</button>
        </div>
        {partyError && <p role="alert" className="mt-2 text-sm text-red-700">{partyError}</p>}
      </fieldset>}
      {!original && <label className="flex items-center gap-2 text-sm font-medium text-primary">
        <input type="checkbox" checked={includeVAT} onChange={event => setIncludeVAT(event.target.checked)} />
        {purchase ? "Record recoverable VAT shown on this invoice" : "Add VAT to this invoice"}
      </label>}
      {original ? (
        <div className="space-y-2">
          {original.lines.map(line => {
            const available = availableReturn(line);
            return (
              <div key={line.id} className="grid items-end gap-2 rounded-lg border border-slate-200 p-3 sm:grid-cols-2">
                <div className="text-sm"><strong className="text-primary">{line.item.name}</strong><p className="text-slate-600">{displayUnits(available, 3, true)}{line.item.unit && ` ${line.item.unit}`} remaining to return · {amount(line.unitPrice)} per unit</p></div>
                <label className={nameClass}>Quantity to return
                  <input className={inputClass} type="number" inputMode="decimal" step="0.001" min="0"
                    max={Number(available) / 1000} value={returns[line.id] ?? ""} disabled={available === BigInt(0)}
                    onChange={event => setReturns({ ...returns, [line.id]: event.target.value })} />
                </label>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="space-y-2">
          {items.map((item, index) => {
            const selectedItem = catalog.items.find(stock => stock.id === item.itemId);
            const update = (change: Partial<DraftItem>) => setItems(current => current.map(row => row.key === item.key ? { ...row, ...change } : row));
            return <div key={item.key} className={`grid items-end gap-2 rounded-lg border border-slate-200 p-3 ${includeVAT ? "sm:grid-cols-[minmax(0,2fr)_1fr_1fr_1fr_auto]" : "sm:grid-cols-[minmax(0,2fr)_1fr_1fr_auto]"}`}>
              <label className={nameClass}>Item {index + 1}<select className={inputClass} value={item.itemId} onChange={event => update({ itemId: event.target.value, unit: "" })} required>
                <option value="">Choose an item</option>
                {catalog.items.map(stock => <option key={stock.id} value={stock.id} disabled={items.some(row => row.key !== item.key && row.itemId === stock.id)}>
                  {stock.name} · {displayUnits(minorUnits(stock.quantity, 3), 3, true)} on hand{stock.unit && ` · Unit: ${stock.unit}`}
                </option>)}
              </select></label>
              <label className={nameClass}>Quantity<input className={inputClass} type="number" inputMode="decimal" min="0.001" step="0.001" value={item.quantity} onChange={event => update({ quantity: event.target.value })} required /></label>
              <label className={nameClass}>{includeVAT ? "Unit price before VAT (Rs)" : "Unit price (Rs)"}<input className={inputClass} type="number" inputMode="decimal" min="0.01" step="0.01" value={item.unitPrice} onChange={event => update({ unitPrice: event.target.value })} required /></label>
              {includeVAT && <label className={nameClass}>VAT rate (%)
                <input className={inputClass} type="number" inputMode="decimal" min="0" max="100" step="0.01"
                  placeholder="Optional" value={item.vat}
                  onChange={event => update({ vat: event.target.value })} />
              </label>}
              <button type="button" className="btn-outline min-h-9" aria-label={`Remove item ${index + 1}`} disabled={items.length < 2}
                onClick={() => setItems(items.filter(row => row.key !== item.key))}><Trash2 size={16} /></button>
              {purchase && selectedItem && !selectedItem.unit && (
                <label className={nameClass}>Unit (optional)
                  <input className={inputClass} maxLength={20} placeholder="e.g. piece or pair" value={item.unit}
                    onChange={event => update({ unit: event.target.value })} />
                </label>
              )}
            </div>;
          })}
          <button type="button" className="btn-outline text-sm" disabled={items.length >= 50} onClick={() => {
            const key = nextKey.current++;
            setItems(current => [...current, { key, itemId: "", quantity: "", unitPrice: "", vat: "", unit: "" }]);
          }}><Plus size={15} /> Add Item</button>
        </div>
      )}
      <label className={`block ${nameClass}`}>Narration<textarea className={inputClass} rows={2} maxLength={500} required value={narration} onChange={event => setNarration(event.target.value)} /></label>
      {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">{error}</p>}
      <div className="flex flex-wrap items-center justify-between gap-2">
        {original ? <span className="text-sm text-slate-600">The return uses the original invoice price and VAT.</span> : (
          <dl className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-primary">
            {includeVAT && <><div><dt>Subtotal</dt><dd>Rs {displayUnits(subtotalPaisa, 2)}</dd></div>
              <div><dt>VAT</dt><dd>Rs {displayUnits(vatPaisa, 2)}</dd></div></>}
            <div className="font-semibold"><dt>Total</dt><dd>Rs {displayUnits(subtotalPaisa + vatPaisa, 2)}</dd></div>
          </dl>
        )}
        <button className="btn-primary text-sm" disabled={busy || addingParty || partySaving || !hasSetup || !date}>{busy ? "Posting…" : `Post ${documentTypes[kind].label}`}</button>
      </div>
    </form>
  );
}

function DocumentDetails({ doc, onReturn, onOriginal, returnAction }: {
  doc: Document; onReturn?: (doc: Document) => void; onOriginal: (number: number) => void; returnAction: string;
}) {
  const original = doc.original;
  const vat = minorUnits(doc.vatAmount ?? "0", 2);
  const showUnit = doc.lines.some(line => Boolean(line.item.unit));
  return (
    <details className="rounded-xl border border-slate-200 p-4">
      <summary className="cursor-pointer text-sm font-semibold text-primary">
        {voucherName(doc.kind, doc.journal.number)} · {doc.partyLedger.name} · {formatBSDateLong(doc.journal.postingDate)} · {amount(doc.total)}
      </summary>
      <p className="my-2 text-sm text-slate-600">{doc.journal.narration}{doc.externalRef && ` · Ref. ${doc.externalRef}`}</p>
      {vat > BigInt(0) && <dl className="my-2 flex flex-wrap gap-x-5 gap-y-1 text-sm">
        <div><dt>Subtotal</dt><dd>Rs {displayUnits(minorUnits(doc.total, 2) - vat, 2)}</dd></div>
        <div><dt>VAT</dt><dd>{amount(doc.vatAmount)}</dd></div>
        <div><dt>Total</dt><dd>{amount(doc.total)}</dd></div>
      </dl>}
      {original && <p className="my-2 text-sm font-medium text-primary">Original invoice{" "}
        <button type="button" className="text-blue-700 underline" onClick={() => onOriginal(original.journal.number)}>
          {voucherName(original.kind, original.journal.number)}
        </button>
      </p>}
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-left text-xs text-slate-600"><tr>
            {["Item", "Quantity", ...(showUnit ? ["Unit"] : []), "Unit price", ...(vat > BigInt(0) ? ["Before VAT", "VAT"] : ["Amount"]), ...(!doc.original ? ["Available to return"] : [])].map(label => <th key={label} scope="col" className="whitespace-nowrap px-2 py-2">{label}</th>)}
          </tr></thead>
          <tbody className="divide-y divide-slate-100 border-y border-slate-100">
            {doc.lines.map(line => <tr key={line.id}>
              <td className="px-2 py-2 font-medium text-primary">{line.item.name}</td><td className="whitespace-nowrap px-2 py-2">{displayUnits(minorUnits(line.quantity, 3), 3, true)}</td>
              {showUnit && <td className="whitespace-nowrap px-2 py-2">{line.item.unit ?? "—"}</td>}
              <td className="whitespace-nowrap px-2 py-2">{amount(line.unitPrice)}</td><td className="whitespace-nowrap px-2 py-2">{amount(line.amount)}</td>
              {vat > BigInt(0) && <td className="whitespace-nowrap px-2 py-2">
                {amount(line.vatAmount)}
                {line.vatRate && <span className="ml-1 text-xs text-slate-600">({line.vatRate}%)</span>}
              </td>}
              {!doc.original && <td className="px-2 py-2">{displayUnits(availableReturn(line), 3, true)}</td>}
            </tr>)}
          </tbody>
        </table>
      </div>
      {onReturn && !doc.original && doc.lines.some(line => availableReturn(line) > BigInt(0)) &&
        <button className="btn-outline mt-3 text-sm" onClick={() => onReturn(doc)}><RotateCcw size={15} /> {returnAction}</button>}
    </details>
  );
}

function Trading({ view, catalog, ledgers, startInvoice, readOnly }: {
  view: "purchases" | "sales"; catalog: Catalog; ledgers: PartyLedger[]; startInvoice: boolean; readOnly: boolean;
}) {
  const purchase = view === "purchases";
  const invoiceKind = purchase ? "PURCHASE" : "SALE";
  const returnKind = purchase ? "DEBIT_NOTE" : "CREDIT_NOTE";
  const returnTab = purchase ? "Debit Notes (Purchase Returns)" : "Credit Notes (Sales Returns)";
  const returnAction = purchase ? "Record Purchase Return" : "Record Sales Return";
  const [mode, setMode] = useState<Kind>(invoiceKind);
  const [posting, setPosting] = useState<Kind | undefined>(startInvoice ? invoiceKind : undefined);
  const [original, setOriginal] = useState<Document>();
  const [success, setSuccess] = useState("");
  const [search, setSearch] = useState("");
  const [invoiceNumber, setInvoiceNumber] = useState<number>();
  const [history, setHistory] = useState<number[]>([]);
  const { mutate } = useSWRConfig();
  const before = history.at(-1);
  const result = useSWR<DocumentPage>(`/inventory/documents?kind=${mode}${before ? `&before=${before}` : ""}${invoiceNumber ? `&invoice=${invoiceNumber}` : ""}`);

  function pickMode(kind: Kind) {
    setMode(kind);
    setSearch("");
    setInvoiceNumber(undefined);
    setHistory([]);
  }

  if (!readOnly && posting) return <VoucherForm kind={posting} original={original} catalog={catalog} ledgers={ledgers}
    onClose={() => setPosting(undefined)} onPost={document => {
      setSuccess(`Posted ${voucherName(document.kind, document.journal.number)} · ${amount(document.total)}`);
      setPosting(undefined);
      pickMode(document.kind);
      void mutate("/inventory/catalog");
      void mutate("/accounting/ledgers");
      void mutate(key => typeof key === "string" && (key.startsWith("/inventory/documents") || key.startsWith("/accounting/journals") || key.startsWith("/accounting/day-book") || key.startsWith("/accounting/ledger-statement") || key.startsWith("/accounting/financial-statements")));
    }} />;

  return (
    <section className="card space-y-4 p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-bold text-primary">{purchase ? "Purchases" : "Sales"}</h2>
        {!readOnly && <button className="btn-primary text-sm" onClick={() => { setOriginal(undefined); setPosting(invoiceKind); setSuccess(""); }}>
          <Plus size={16} /> New {documentTypes[invoiceKind].label}
        </button>}
      </div>
      {success && <p role="status" className="rounded-lg bg-emerald-50 p-3 text-sm font-medium text-emerald-800">{success}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" aria-pressed={mode === invoiceKind} className="btn-outline text-sm" onClick={() => pickMode(invoiceKind)}>Invoices</button>
        <button type="button" aria-pressed={mode === returnKind} className="btn-outline text-sm" onClick={() => pickMode(returnKind)}>{returnTab}</button>
      </div>
      <form className="flex flex-wrap items-end gap-2" onSubmit={event => {
        event.preventDefault();
        const match = /^(?:[a-z]+-)?(\d+)$/i.exec(search.trim());
        const number = match ? Number(match[1]) : 0;
        setInvoiceNumber(number > 0 && number <= 2_147_483_647 ? number : undefined);
        setHistory([]);
      }}>
        <label className={nameClass}>Voucher number<input className={inputClass} value={search} onChange={event => setSearch(event.target.value)} placeholder={purchase ? "e.g. PI-000001" : "e.g. SI-000002"} /></label>
        <button className="btn-outline text-sm"><Search size={16} /> Find</button>
        {invoiceNumber && <button type="button" className="btn-outline text-sm" onClick={() => { setSearch(""); setInvoiceNumber(undefined); }}>Clear</button>}
      </form>
      {result.error && <p role="alert" className="text-sm text-red-700">Could not load vouchers. <button onClick={() => void result.mutate()} className="underline">Retry</button></p>}
      {result.isLoading && <p role="status" className="text-sm text-slate-600">Loading vouchers…</p>}
      {result.data?.documents.length === 0 && <p className="text-sm text-slate-600">No matching vouchers.</p>}
      {result.data?.documents.map(doc => <DocumentDetails key={doc.id} doc={doc} returnAction={returnAction}
        onOriginal={number => { pickMode(invoiceKind); setSearch(voucherName(invoiceKind, number)); setInvoiceNumber(number); }}
        onReturn={readOnly ? undefined : selected => { setOriginal(selected); setPosting(returnKind); setSuccess(""); }} />)}
      {(history.length > 0 || result.data?.nextBefore) && <div className="flex justify-end gap-2">
        <button className="btn-outline text-sm" disabled={!history.length} onClick={() => setHistory(history.slice(0, -1))}>Newer</button>
        <button className="btn-outline text-sm" disabled={!result.data?.nextBefore} onClick={() => {
          if (result.data?.nextBefore) setHistory([...history, result.data.nextBefore]);
        }}>Older</button>
      </div>}
    </section>
  );
}

export function InventoryWorkspace({ view, ledgers, startInvoice = false, readOnly }: {
  view: Workspace; ledgers: PartyLedger[]; startInvoice?: boolean; readOnly: boolean;
}) {
  const catalog = useSWR<Catalog>("/inventory/catalog");
  if (catalog.error) return <p role="alert" className="card p-4 text-sm text-red-700">Could not load stock. <button className="underline" onClick={() => void catalog.mutate()}>Retry</button></p>;
  if (!catalog.data) return <p role="status" className="card p-4 text-sm text-slate-600">Loading stock…</p>;
  if (view === "stock") return <StockCatalog catalog={catalog.data} onChange={catalog.mutate} readOnly={readOnly} />;
  return <Trading view={view} catalog={catalog.data} ledgers={ledgers} startInvoice={startInvoice} readOnly={readOnly} />;
}
