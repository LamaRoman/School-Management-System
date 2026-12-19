import { useState } from "react";
import { api } from "@/lib/api";
import toast from "react-hot-toast";
import { Plus, Trash2, X, Edit2 } from "lucide-react";
import { useConfirm } from "@/components/ui/ConfirmDialog";
import type { FeeCategory } from "./feeTypes";

export function CategoriesTab({ categories, reloadCategories, readOnly }: { categories: FeeCategory[]; reloadCategories: () => Promise<unknown>; readOnly?: boolean }) {
  const showConfirm = useConfirm();
  const [showForm, setShowForm] = useState(false);
  const [name, setName] = useState(""); const [description, setDescription] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState(""); const [editDesc, setEditDesc] = useState("");

  const handleAdd = async () => { if (!name.trim()) return; try { await api.post("/fees/categories", { name: name.trim(), description: description.trim() || undefined }); toast.success("Added"); setName(""); setDescription(""); setShowForm(false); await reloadCategories(); } catch (e: unknown) { toast.error(e instanceof Error ? e.message : "Unable to save changes."); } };
  const handleStartEdit = (cat: FeeCategory) => { setEditingId(cat.id); setEditName(cat.name); setEditDesc(cat.description || ""); };
  const handleSaveEdit = async () => { if (!editingId || !editName.trim()) return; try { await api.put(`/fees/categories/${editingId}`, { name: editName.trim(), description: editDesc.trim() || undefined }); toast.success("Updated"); setEditingId(null); await reloadCategories(); } catch (e: unknown) { toast.error(e instanceof Error ? e.message : "Unable to save changes."); } };
  const handleDelete = async (id: string) => { if (!await showConfirm({ title: "Remove category", message: "This fee category will be removed.", confirmLabel: "Remove", variant: "danger" })) return; try { await api.delete(`/fees/categories/${id}`); toast.success("Removed"); await reloadCategories(); } catch (e: unknown) { toast.error(e instanceof Error ? e.message : "Unable to save changes."); } };

  return (
    <div>
      <div className="flex items-center justify-between mb-4">
        <h2 className="font-semibold text-primary">{categories.length} Categories</h2>
        {!readOnly && <button onClick={() => setShowForm(!showForm)} className="btn-primary text-xs"><Plus size={14} /> Add</button>}
      </div>
      {!readOnly && showForm && (<div className="card p-4 mb-4"><div className="flex gap-3 items-end"><div className="flex-1"><label className="label">Name *</label><input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g., Tuition Fee" /></div><div className="flex-1"><label className="label">Description</label><input className="input" value={description} onChange={(e) => setDescription(e.target.value)} /></div><button onClick={handleAdd} className="btn-primary text-xs">Add</button><button onClick={() => setShowForm(false)} className="btn-ghost text-xs"><X size={14} /></button></div></div>)}
      <div className="card overflow-hidden">
        <div className="overflow-x-auto"><table className="w-full text-sm">
          <thead><tr className="table-header"><th className="text-left px-5 py-3">#</th><th className="text-left px-5 py-3">Name</th><th className="text-left px-5 py-3">Description</th>{!readOnly && <th className="text-right px-5 py-3">Actions</th>}</tr></thead>
          <tbody>{categories.map((cat, i) => (
            <tr key={cat.id} className="border-t border-gray-100 hover:bg-surface">
              <td className="px-5 py-3 text-gray-400">{i + 1}</td>
              <td className="px-5 py-3">{editingId === cat.id ? <input className="text-sm px-2 py-1 border border-primary rounded w-full" value={editName} onChange={(e) => setEditName(e.target.value)} autoFocus /> : <span className="font-medium text-primary">{cat.name}</span>}</td>
              <td className="px-5 py-3">{editingId === cat.id ? <input className="text-sm px-2 py-1 border border-gray-200 rounded w-full" value={editDesc} onChange={(e) => setEditDesc(e.target.value)} /> : <span className="text-gray-500">{cat.description || "—"}</span>}</td>
              {!readOnly && <td className="px-5 py-3 text-right">{editingId === cat.id ? (<><button onClick={handleSaveEdit} className="text-xs text-primary hover:underline">Save</button><button onClick={() => setEditingId(null)} className="text-xs text-gray-400 hover:underline ml-2">Cancel</button></>) : (<><button onClick={() => handleStartEdit(cat)} className="p-1.5 hover:bg-surface rounded text-gray-400 hover:text-primary"><Edit2 size={14} /></button><button onClick={() => handleDelete(cat.id)} className="p-1.5 hover:bg-red-50 rounded text-gray-400 hover:text-red-600"><Trash2 size={14} /></button></>)}</td>}
            </tr>))}</tbody>
        </table></div>
        {categories.length === 0 && <div className="p-8 text-center text-gray-400 text-sm">No categories.</div>}
      </div>
    </div>
  );
}
