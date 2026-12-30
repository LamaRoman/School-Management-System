"use client";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { useState } from "react";
import useSWR, { useSWRConfig } from "swr";
import toast from "react-hot-toast";
import { api, getErrorMessage } from "@/lib/api";
import { Plus, UserCheck } from "lucide-react";
import { useConfirm } from "@/components/ui/ConfirmDialog";
import SchoolAccessStatus, { type SchoolAccess } from "./SchoolAccessStatus";
import SchoolWebsiteIntegration from "./SchoolWebsiteIntegration";
import SchoolSubscriptionPanel from "@/features/subscriptions/SchoolSubscriptionPanel";

interface SchoolDetail extends SchoolAccess {
  id: string;
  name: string;
  nameNp?: string;
  code?: string;
  address?: string;
  phone?: string;
  email?: string;
  logo?: string;
  websiteUrl?: string;
  hasWebsiteRevalidateSecret?: boolean;
}

interface Admin {
  id: string;
  email: string;
  isActive: boolean;
  needsManualPasswordSetup?: boolean;
}

export default function SchoolDetailPage({ id }: { id: string }) {
  const schoolPath = `/super-admin/schools/${id}`;
  const confirm = useConfirm();
  const router = useRouter();
  const { mutate } = useSWRConfig();
  const { data: school, error: schoolError, isLoading: loading, mutate: refreshSchool } = useSWR<SchoolDetail>(schoolPath);
  const { data: admins, error: adminsError, mutate: refreshAdmins } = useSWR<Admin[]>(`${schoolPath}/admins`);
  const [accessAction, setAccessAction] = useState<"access" | "delete" | "cancel-delete" | "delete-now" | null>(null);
  const [showAddAdmin, setShowAddAdmin] = useState(false);
  const [adminForm, setAdminForm] = useState({ email: "", password: "" });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState(false);
  const [editForm, setEditForm] = useState({ name: "", code: "", address: "", phone: "", email: "" });
  const [resetAdmin, setResetAdmin] = useState<Admin | null>(null);
  const [resetting, setResetting] = useState(false);
  const [resetError, setResetError] = useState("");

  const handleEdit = () => {
    if (!school) return;
    if (!editing) {
      setEditForm({
        name: school.name,
        code: school.code || "",
        address: school.address || "",
        phone: school.phone || "",
        email: school.email || "",
      });
    }
    setEditing(!editing);
  };

  const handleResetAdminPassword = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!resetAdmin) return;
    const password = String(new FormData(event.currentTarget).get("password") ?? "");
    setResetting(true);
    setResetError("");
    try {
      await api.put(`${schoolPath}/admins/${resetAdmin.id}/reset-password`, { password });
      setResetAdmin(null);
      toast.success("Password saved. Share it directly with the school admin.");
      void refreshAdmins();
    } catch (err) {
      setResetError(getErrorMessage(err, "Could not reset the school admin password"));
    } finally {
      setResetting(false);
    }
  };

  const handleAddAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError("");
    try {
      await api.post(`${schoolPath}/admins`, adminForm);
      setAdminForm({ email: "", password: "" });
      setShowAddAdmin(false);
      void refreshAdmins();
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const refreshAccess = (access: SchoolAccess) => {
    void refreshSchool(current => current && { ...current, ...access }, { revalidate: false });
    void mutate<(SchoolAccess & { id: string })[]>(
      "/super-admin/schools",
      schools => schools?.map(item => item.id === id ? { ...item, ...access } : item),
    );
  };

  const handleAccess = async () => {
    if (!school || school.deleteAfter || accessAction) return;
    const isActive = !school.isActive;
    const accepted = await confirm({
      title: `${isActive ? "Reactivate" : "Suspend"} access for ${school.name}?`,
      message: isActive
        ? "School users with active accounts can sign in again."
        : "School users will be signed out and blocked from signing in. School records are retained, and you can reactivate access later.",
      confirmLabel: isActive ? "Reactivate access" : "Suspend access",
      variant: isActive ? "info" : "warning",
    });
    if (!accepted) return;

    setAccessAction("access");
    try {
      const access = await api.patch<SchoolAccess>(`${schoolPath}/access`, { isActive });
      refreshAccess(access);
      setShowAddAdmin(false);
      setResetAdmin(null);
      toast.success(isActive ? "School access reactivated" : "School access suspended");
    } catch (err) {
      toast.error(getErrorMessage(err, "Could not change school access"));
      void refreshSchool();
      void mutate("/super-admin/schools");
    } finally {
      setAccessAction(null);
    }
  };

  const handleDelete = async () => {
    if (!school || school.deleteAfter || accessAction) return;
    const accepted = await confirm({
      title: `Delete ${school.name}?`,
      message: "School access will end immediately. The school and all its data will be permanently deleted after 14 days. You can withdraw the scheduled deletion before that deadline.",
      confirmLabel: "Schedule deletion",
      typeToConfirm: "delete school",
    });
    if (!accepted) return;
    setAccessAction("delete");
    try {
      const { deleteAfter } = await api.delete<{ deleteAfter: string }>(
        schoolPath, { confirm: "delete school" },
      );
      refreshAccess({ isActive: false, deleteAfter });
      setEditing(false);
      setShowAddAdmin(false);
      setResetAdmin(null);
      toast.success("School deletion scheduled");
      void refreshAdmins();
    } catch (err) {
      toast.error(getErrorMessage(err, "Could not schedule school deletion"));
    } finally {
      setAccessAction(null);
    }
  };

  const handleCancelDeletion = async () => {
    if (!school?.deleteAfter || Date.parse(school.deleteAfter) <= Date.now() || accessAction) return;
    if (!await confirm({
      title: `Withdraw deletion for ${school.name}?`,
      message: "The school and its records will be retained. School access stays suspended until you reactivate it explicitly. Individual account statuses are not changed. For schools scheduled previously, review disabled staff accounts before restoring access.",
      confirmLabel: "Withdraw deletion", variant: "info",
    })) return;
    setAccessAction("cancel-delete");
    try {
      const access = await api.post<SchoolAccess>(`${schoolPath}/deletion/cancel`, { confirm: "cancel deletion" });
      refreshAccess(access);
      toast.success("Deletion withdrawn. School access remains suspended.");
    } catch (err) {
      toast.error(getErrorMessage(err, "Could not withdraw school deletion"));
      void refreshSchool();
    } finally { setAccessAction(null); }
  };

  const handleDeleteNow = async () => {
    if (!school?.deleteAfter || accessAction) return;
    if (!await confirm({
      title: `Permanently delete ${school.name} now?`,
      message: "This immediately and permanently removes this school, its records, and stored school uploads. There is no remaining withdrawal period. This cannot be undone.",
      confirmLabel: "Delete now", variant: "danger", typeToConfirm: "delete now",
    })) return;
    setAccessAction("delete-now");
    try {
      await api.delete(`${schoolPath}/deletion/now`, { confirm: "delete now" });
      void mutate("/super-admin/schools");
      toast.success("School permanently deleted");
      router.replace("/super-admin/schools");
    } catch (err) {
      toast.error(getErrorMessage(err, "Could not complete school deletion"));
      void refreshSchool();
      void mutate("/super-admin/schools");
    } finally { setAccessAction(null); }
  };

  const handleSaveEdit = async () => {
    setSaving(true);
    try {
      await api.put(schoolPath, editForm);
      setEditing(false);
      void refreshSchool();
      void mutate("/super-admin/schools");
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  if (loading) return <div className="card p-5 text-sm text-gray-600">Loading school…</div>;
  if (!school) return (
    <div className="card p-5 text-sm" role="alert">
      <p>{getErrorMessage(schoolError, "Could not load school details.")}</p>
      <button type="button" onClick={() => void refreshSchool()} className="btn-outline mt-3">Retry</button>
    </div>
  );

  return (
    <div>
      <div className="card p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-4">
            {school.logo && (
              <Image unoptimized width={64} height={64} src={school.logo} alt="" className="w-16 h-16 object-contain rounded-lg border border-gray-200 bg-white p-1" />
            )}
            <div>
              <h2 className="text-xl font-display font-bold text-gray-800">{school.name}</h2>
              {school.nameNp && <p className="text-gray-500">{school.nameNp}</p>}
              <div className="flex flex-wrap gap-x-4 mt-2 text-sm text-gray-600">
                {school.code && <span>{school.code}</span>}
                {school.address && <span>{school.address}</span>}
                {school.phone && <span>{school.phone}</span>}
              </div>
              <div className="mt-2"><SchoolAccessStatus school={school} /></div>
            </div>
          </div>
          {!school.deleteAfter && <div className="flex flex-wrap gap-2">
            <button onClick={handleEdit} className="btn-outline text-sm">
              {editing ? "Cancel" : "Edit school"}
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

            <button onClick={handleSaveEdit} disabled={saving} className="btn-primary text-sm">
              {saving ? "Saving..." : "Save Changes"}
            </button>
          </div>
        )}

        <section className="mt-4 border-t border-gray-100 pt-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-semibold text-gray-800">School admins</h3>
            {school.isActive && <button onClick={() => setShowAddAdmin(!showAddAdmin)} className="btn-primary text-sm">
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
              <button type="submit" disabled={saving} className="btn-primary text-sm">
                {saving ? "Adding..." : "Add User"}
              </button>
            </form>
          )}

          {adminsError ? (
            <p role="alert" className="mt-2 text-sm text-gray-600">
              Could not load school admins.{" "}
              <button type="button" onClick={() => void refreshAdmins()} className="text-primary underline">Retry</button>
            </p>
          ) : !admins ? (
            <p className="mt-2 text-sm text-gray-600">Loading admins…</p>
          ) : admins.length === 0 ? (
            <p className="mt-2 text-sm text-gray-600">No admins found.</p>
          ) : (
            <div className="mt-2 space-y-2">
              {admins.map((admin) => (
                <div key={admin.id} className="flex flex-wrap items-center justify-between gap-2 border rounded-lg px-4 py-3">
                  <div className="flex items-center gap-3">
                    <UserCheck size={16} className="shrink-0 text-gray-400" />
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-gray-800 wrap-break-word">{admin.email}</p>
                      <p className="text-xs text-gray-600">
                        {admin.needsManualPasswordSetup ? "Password setup needed" : admin.isActive ? "Active account" : "Disabled account"}
                      </p>
                    </div>
                  </div>
                  {!school.deleteAfter && (admin.isActive || admin.needsManualPasswordSetup) && (
                    <button type="button" onClick={() => { setResetAdmin(admin); setResetError(""); }} disabled={resetting} className="btn-ghost">
                      Reset password
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
          {resetAdmin && !school.deleteAfter && (
            <form key={resetAdmin.id} method="post" onSubmit={handleResetAdminPassword} className="mt-3 space-y-3 rounded-lg border border-gray-200 bg-surface p-3">
              <p className="wrap-anywhere text-sm text-gray-700">Set a new password for <strong>{resetAdmin.email}</strong> and share it with them directly.</p>
              <label className="block text-sm font-medium text-gray-700">
                New password
                <input name="password" type="password" className="input mt-1 bg-white" required minLength={6} maxLength={72} autoComplete="new-password" />
              </label>
              {resetError && <p role="alert" className="text-sm text-red-700">{resetError}</p>}
              <div className="flex flex-wrap gap-2">
                <button type="submit" disabled={resetting} className="btn-primary">{resetting ? "Saving…" : "Save new password"}</button>
                <button type="button" disabled={resetting} onClick={() => setResetAdmin(null)} className="btn-ghost">Cancel</button>
              </div>
            </form>
          )}
        </section>

        <SchoolSubscriptionPanel key={school.id} schoolId={school.id} schoolName={school.name} disabled={!!school.deleteAfter} />

        <SchoolWebsiteIntegration school={school} onSaved={() => void refreshSchool()} />

        <section className="mt-4 border-t border-gray-100 pt-4">
          <h3 className="font-semibold text-gray-800">School access</h3>
          <p className="mt-1 text-sm text-gray-600">
            {school.deleteAfter
              ? "School access is disabled while deletion is scheduled."
              : school.isActive
                ? "Temporarily block school sign-ins and retain all school records."
                : "Restore sign-ins for users with active accounts."}
          </p>
          {!school.deleteAfter && (
            <button type="button" onClick={handleAccess} disabled={accessAction !== null} className={school.isActive ? "mt-3 rounded-lg border border-amber-300 bg-white px-4 py-2 text-sm font-semibold text-amber-800 hover:bg-amber-50 disabled:opacity-50" : "btn-primary mt-3 text-sm"}>
              {accessAction === "access" ? "Updating access…" : school.isActive ? "Suspend access" : "Reactivate access"}
            </button>
          )}
        </section>

        <section className="mt-4 border-t border-gray-100 pt-4">
          <h3 className="font-semibold text-gray-800">Permanent deletion</h3>
          {school.deleteAfter ? (
            <>
            <p className="mt-1 text-sm text-red-700">
              Permanent deletion is scheduled for{" "}
              <time dateTime={school.deleteAfter}>{new Intl.DateTimeFormat("en-NP", {
                dateStyle: "long", timeStyle: "short", timeZone: "Asia/Kathmandu",
              }).format(new Date(school.deleteAfter))}</time> Nepal time.
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              {Date.parse(school.deleteAfter) > Date.now() && <button type="button" onClick={handleCancelDeletion} disabled={accessAction !== null} className="rounded-lg border border-teal-200 px-4 py-2 text-sm font-semibold text-teal-800 hover:bg-teal-50 disabled:opacity-50">
                {accessAction === "cancel-delete" ? "Withdrawing…" : "Withdraw deletion"}
              </button>}
              <button type="button" onClick={handleDeleteNow} disabled={accessAction !== null} className="rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-50">
                {accessAction === "delete-now" ? "Deleting…" : "Delete now"}
              </button>
            </div>
            {Date.parse(school.deleteAfter) > Date.now() && <p className="mt-2 text-xs text-slate-600">Withdraw within {Math.ceil((Date.parse(school.deleteAfter) - Date.now()) / 86_400_000)} days. Deleting now is irreversible.</p>}
            </>
          ) : (
            <>
              <p className="mt-1 text-sm text-gray-600">End school access immediately and permanently remove its records after 14 days.</p>
              <button
                type="button"
                onClick={handleDelete}
                disabled={accessAction !== null}
                className="mt-3 rounded-lg border border-red-200 px-3 py-2 text-sm font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50"
              >
                {accessAction === "delete" ? "Scheduling…" : "Schedule deletion"}
              </button>
            </>
          )}
        </section>
      </div>
    </div>
  );
}
