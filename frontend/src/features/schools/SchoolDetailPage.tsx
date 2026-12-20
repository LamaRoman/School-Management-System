"use client";
import Image from "next/image";
import { useCallback, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import toast from "react-hot-toast";
import { api, getErrorMessage } from "@/lib/api";
import { ArrowLeft, Plus, UserCheck, Upload, Copy, Check } from "lucide-react";
import Link from "next/link";
import { useConfirm } from "@/components/ui/ConfirmDialog";

interface SchoolDetail {
  id: string;
  name: string;
  nameNp?: string;
  code?: string;
  address?: string;
  phone?: string;
  email?: string;
  estdYear?: string;
  motto?: string;
  logo?: string;
  websiteUrl?: string;
  hasWebsiteRevalidateSecret?: boolean;
  isActive: boolean;
  deleteAfter?: string | null;
  _count: { users: number; teachers: number; academicYears: number };
}

interface Admin {
  id: string;
  email: string;
  role: string;
  isActive: boolean;
  createdAt: string;
}

export default function SchoolDetailPage() {
  const { id } = useParams<{ id: string }>();
  const confirm = useConfirm();
  const [deleting, setDeleting] = useState(false);
  const [school, setSchool] = useState<SchoolDetail | null>(null);
  const [admins, setAdmins] = useState<Admin[]>([]);
  const [loading, setLoading] = useState(true);
  const [showAddAdmin, setShowAddAdmin] = useState(false);
  const [adminForm, setAdminForm] = useState({ email: "", password: "" });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState(false);
  const [editForm, setEditForm] = useState({ name: "", code: "", address: "", phone: "", email: "", websiteUrl: "", websiteRevalidateSecret: "" });
  const [uploading, setUploading] = useState(false);
  const [copiedId, setCopiedId] = useState(false);

  const handleCopyId = () => {
    if (!school) return;
    navigator.clipboard.writeText(school.id);
    setCopiedId(true);
    setTimeout(() => setCopiedId(false), 1500);
  };

  const fetchData = useCallback(() => {
    return Promise.all([
      api.get<SchoolDetail>(`/super-admin/schools/${id}`),
      api.get<Admin[]>(`/super-admin/schools/${id}/admins`),
    ]).then(([s, a]) => {
      setSchool(s);
      setAdmins(a);
      setEditForm({
        name: s.name,
        code: s.code || "",
        address: s.address || "",
        phone: s.phone || "",
        email: s.email || "",
        websiteUrl: s.websiteUrl || "",
        // The secret is never sent back by the API. Leave the field blank —
        // an empty value on save keeps the existing secret unchanged.
        websiteRevalidateSecret: "",
      });
    }).catch((err) => console.error(err)).finally(() => setLoading(false));
  }, [id]);

  useEffect(() => { void fetchData(); }, [fetchData]);

  const handleLogoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) { toast.error("Logo must be under 2MB"); return; }
    setUploading(true);
    try {
      const formData = new FormData();
      formData.append("logo", file);
      const res = await fetch(`${process.env.NEXT_PUBLIC_API_URL || ""}/super-admin/schools/${id}/logo`, {
        method: "POST",
        credentials: "include",
        body: formData,
      });
      if (!res.ok) throw new Error("Upload failed");
      fetchData();
    } catch (err) {
      toast.error(getErrorMessage(err, "Upload failed"));
    } finally {
      setUploading(false);
      e.target.value = "";
    }
  };

  const handleAddAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError("");
    try {
      await api.post(`/super-admin/schools/${id}/admins`, adminForm);
      setAdminForm({ email: "", password: "" });
      setShowAddAdmin(false);
      fetchData();
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!school || school.deleteAfter || deleting) return;
    const accepted = await confirm({
      title: `Delete ${school.name}?`,
      message: "School access will end immediately. The school and all its data will be permanently deleted after 14 days. This action cannot be undone.",
      confirmLabel: "Schedule deletion",
      typeToConfirm: "delete school",
    });
    if (!accepted) return;
    setDeleting(true);
    try {
      const { deleteAfter } = await api.delete<{ deleteAfter: string }>(
        `/super-admin/schools/${id}`, { confirm: "delete school" },
      );
      setSchool(current => current ? { ...current, isActive: false, deleteAfter } : current);
      setEditing(false);
      setShowAddAdmin(false);
      toast.success("School deletion scheduled");
      void fetchData();
    } catch (err) {
      toast.error(getErrorMessage(err, "Could not schedule school deletion"));
    } finally {
      setDeleting(false);
    }
  };

  const handleSaveEdit = async () => {
    if (editForm.websiteUrl && !editForm.code) {
      toast.error("Set a school code before connecting a website — it keeps the internal ID out of public URLs.");
      return;
    }
    setSaving(true);
    try {
      await api.put(`/super-admin/schools/${id}`, editForm);
      setEditing(false);
      fetchData();
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  if (loading) return <div className="text-gray-400 text-center py-20">Loading...</div>;
  if (!school) return <div className="text-red-500 text-center py-20">School not found</div>;

  return (
    <div>
      <Link href="/super-admin/schools" className="flex items-center gap-1 text-sm text-gray-500 hover:text-gray-700 mb-4">
        <ArrowLeft size={14} /> Back to Schools
      </Link>

      <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-6 mb-6">
        <div className="flex items-start justify-between mb-4">
          <div className="flex items-start gap-4">
            {school.logo ? (
              <Image unoptimized width={64} height={64} src={school.logo} alt="" className="w-16 h-16 object-contain rounded-lg border border-gray-200 bg-white p-1" />
            ) : (
              <div className="w-16 h-16 rounded-lg border-2 border-dashed border-gray-300 flex items-center justify-center text-gray-400 text-[10px]">No logo</div>
            )}
            <div>
              <h1 className="text-2xl font-display font-bold text-gray-800">{school.name}</h1>
              {school.nameNp && <p className="text-gray-500">{school.nameNp}</p>}
              <button
                type="button"
                onClick={handleCopyId}
                title="Copy School ID (needed for SMS_SCHOOL_ID on the school's website)"
                className="mt-1 inline-flex items-center gap-1.5 text-xs text-gray-400 hover:text-gray-600 font-mono"
              >
                {copiedId ? <Check size={12} className="text-green-500" /> : <Copy size={12} />}
                {copiedId ? "Copied!" : school.id}
              </button>
              <div className="flex gap-4 mt-2 text-sm text-gray-500">
                {school.address && <span>{school.address}</span>}
                {school.phone && <span>{school.phone}</span>}
              </div>
              {!school.deleteAfter && <label className="mt-2 inline-flex items-center gap-1 text-xs text-primary cursor-pointer hover:underline">
                <Upload size={12} /> {uploading ? "Uploading..." : "Change Logo"}
                <input type="file" accept="image/*" onChange={handleLogoUpload} disabled={uploading} className="hidden" />
              </label>}
            </div>
          </div>
          {!school.deleteAfter && <div className="flex flex-wrap gap-2">
            <button onClick={() => setEditing(!editing)} className="px-3 py-1.5 border rounded-lg text-sm text-gray-600 hover:bg-gray-50">
              {editing ? "Cancel" : "Edit"}
            </button>
            <button
              onClick={handleDelete}
              disabled={deleting}
              className="rounded-lg bg-red-600 px-3 py-1.5 text-sm text-white hover:bg-red-700 disabled:opacity-50"
            >
              {deleting ? "Scheduling…" : "Delete school"}
            </button>
          </div>}
        </div>

        {editing && !school.deleteAfter && (
          <div className="border-t pt-4 mt-4 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <input value={editForm.name} onChange={(e) => setEditForm({ ...editForm, name: e.target.value })} placeholder="Name" className="border rounded-lg px-3 py-2 text-sm" />
              <input value={editForm.code} onChange={(e) => setEditForm({ ...editForm, code: e.target.value.toUpperCase() })} placeholder="School Code (e.g. GHS) — used in receipt numbers" maxLength={6} className="border rounded-lg px-3 py-2 text-sm uppercase" />
              <input value={editForm.address} onChange={(e) => setEditForm({ ...editForm, address: e.target.value })} placeholder="Address" className="border rounded-lg px-3 py-2 text-sm" />
              <input value={editForm.phone} onChange={(e) => setEditForm({ ...editForm, phone: e.target.value })} placeholder="Phone" className="border rounded-lg px-3 py-2 text-sm" />
              <input value={editForm.email} onChange={(e) => setEditForm({ ...editForm, email: e.target.value })} placeholder="Email" className="border rounded-lg px-3 py-2 text-sm" />
            </div>

            <div>
              <p className="text-xs font-semibold text-gray-500 mb-2">Public Website (optional)</p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <input
                  value={editForm.websiteUrl}
                  onChange={(e) => setEditForm({ ...editForm, websiteUrl: e.target.value })}
                  placeholder="https://theschool.com"
                  type="url"
                  className="border rounded-lg px-3 py-2 text-sm"
                />
                <div className="flex gap-2">
                  <input
                    value={editForm.websiteRevalidateSecret}
                    onChange={(e) => setEditForm({ ...editForm, websiteRevalidateSecret: e.target.value })}
                    placeholder={school.hasWebsiteRevalidateSecret ? "Secret set — leave blank to keep" : "Revalidate secret"}
                    type="text"
                    className="border rounded-lg px-3 py-2 text-sm flex-1"
                  />
                  <button
                    type="button"
                    onClick={() => setEditForm({ ...editForm, websiteRevalidateSecret: crypto.randomUUID() })}
                    className="px-3 py-2 border rounded-lg text-xs text-gray-600 hover:bg-gray-50 whitespace-nowrap"
                  >
                    Generate
                  </button>
                </div>
              </div>
              <p className="text-xs text-gray-400 mt-1">
                Setting these lets this school&apos;s website read its gallery from <code>/public/gallery/{school.code || id}</code> and get
                notified when content changes. Prefer the school code over the raw ID in the website&apos;s config — both work, but the code keeps the internal ID out of public pages.
                The secret must match the <code>REVALIDATE_SECRET</code> configured on that website.
              </p>
            </div>

            <button onClick={handleSaveEdit} disabled={saving} className="px-4 py-2 bg-gray-900 text-white rounded-lg text-sm hover:bg-gray-800 disabled:opacity-50">
              {saving ? "Saving..." : "Save Changes"}
            </button>
          </div>
        )}

        <div className="flex gap-6 mt-4 text-sm">
          <span className="text-gray-500">Users: <strong className="text-gray-800">{school._count.users}</strong></span>
          <span className="text-gray-500">Teachers: <strong className="text-gray-800">{school._count.teachers}</strong></span>
          <span className="text-gray-500">Academic Years: <strong className="text-gray-800">{school._count.academicYears}</strong></span>
          <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${school.isActive ? "bg-green-100 text-green-700" : "bg-red-100 text-red-600"}`}>
            {school.deleteAfter ? "Deletion scheduled" : school.isActive ? "Active" : "Inactive"}
          </span>
        </div>
        {school.deleteAfter && <p className="mt-3 text-sm text-red-700">
          Access is disabled. Permanent deletion is scheduled for{" "}
          <time dateTime={school.deleteAfter}>{new Intl.DateTimeFormat("en-NP", {
            dateStyle: "long", timeStyle: "short", timeZone: "Asia/Kathmandu",
          }).format(new Date(school.deleteAfter))}</time> Nepal time.
        </p>}
      </div>

      {/* Admins Section */}
      <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-6">
        <div className="flex items-center justify-between mb-4">
          <h2 className="font-semibold text-gray-800">School Admins</h2>
          {school.isActive && <button onClick={() => setShowAddAdmin(!showAddAdmin)} className="flex items-center gap-1 px-3 py-1.5 bg-gray-900 text-white rounded-lg text-sm hover:bg-gray-800">
            <Plus size={14} /> Add Admin
          </button>}
        </div>

        {showAddAdmin && school.isActive && (
          <form onSubmit={handleAddAdmin} className="border rounded-lg p-4 mb-4 space-y-3 bg-gray-50">
            {error && <p className="text-red-500 text-sm">{error}</p>}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <input required placeholder="Email" type="email" value={adminForm.email} onChange={(e) => setAdminForm({ ...adminForm, email: e.target.value.toLowerCase() })} className="border rounded-lg px-3 py-2 text-sm" />
              <input required placeholder="Password" type="password" value={adminForm.password} onChange={(e) => setAdminForm({ ...adminForm, password: e.target.value })} className="border rounded-lg px-3 py-2 text-sm" />
            </div>
            <button type="submit" disabled={saving} className="px-4 py-2 bg-gray-900 text-white rounded-lg text-sm disabled:opacity-50">
              {saving ? "Adding..." : "Add User"}
            </button>
          </form>
        )}

        {admins.length === 0 ? (
          <p className="text-gray-400 text-sm">No admins found.</p>
        ) : (
          <div className="space-y-2">
            {admins.map((admin) => (
              <div key={admin.id} className="flex items-center justify-between border rounded-lg px-4 py-3">
                <div className="flex items-center gap-3">
                  <UserCheck size={16} className="text-gray-400" />
                  <div>
                    <p className="text-sm font-medium text-gray-800">{admin.email}</p>
                    <p className="text-xs text-gray-400">{admin.role} · {admin.isActive ? "Active" : "Inactive"}</p>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
