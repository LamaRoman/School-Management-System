"use client";
import DataState from "@/components/ui/DataState";
import { useState } from "react";
import useSWR from "swr";
import { api, getErrorMessage } from "@/lib/api";
import toast from "react-hot-toast";
import { Plus, Edit2, X, KeyRound, UserCheck, UserX, ShieldOff, Shield, Trash2 } from "lucide-react";
import { useConfirm } from "@/components/ui/ConfirmDialog";
import { notifySetupEmailResult, ResendStaffSetupButton, StaffAccountStatus } from "./StaffSetupControls";
import TeacherAccountForm from "./TeacherAccountForm";
import { loginEmailOf, staffDisplayEmail } from "./staffDisplayEmail";
import { useSchoolSubscription } from "@/hooks/useSchoolSubscription";
import { canRead, canWrite } from "@/features/subscriptions/subscriptionTypes";

// ─── Types ──────────────────────────────────────────────

interface Assignment {
  id: string;
  isClassTeacher: boolean;
  section: { name: string; grade: { name: string } };
  subject: { name: string } | null;
}

interface Teacher {
  id: string;
  name: string;
  nameNp?: string;
  phone?: string;
  email?: string;
  isActive: boolean;
  assignments: Assignment[];
  user?: { id: string; email: string; isActive: boolean; staffPasswordSetupPending?: boolean } | null;
}

interface StaffUser {
  id: string;
  email: string;
  role: string;
  isActive: boolean;
  createdAt: string;
  staffPasswordSetupPending?: boolean;
}

function buildAssignmentSummary(assignments: Assignment[]): { label: string; isClassTeacher: boolean; subjects: string[] }[] {
  if (!assignments || assignments.length === 0) return [];
  const sectionMap = new Map<string, { label: string; isClassTeacher: boolean; subjects: string[] }>();
  for (const a of assignments) {
    const key = `${a.section.grade.name}-${a.section.name}`;
    const existing = sectionMap.get(key);
    if (existing) {
      if (a.isClassTeacher) existing.isClassTeacher = true;
      if (a.subject) existing.subjects.push(a.subject.name);
    } else {
      sectionMap.set(key, { label: key, isClassTeacher: a.isClassTeacher, subjects: a.subject ? [a.subject.name] : [] });
    }
  }
  return Array.from(sectionMap.values());
}

// ─── Main Page ──────────────────────────────────────────

export default function StaffPage() {
  const [tab, setTab] = useState<"teachers" | "accountants">("teachers");
  const { data: subscription } = useSchoolSubscription();
  const showAccountants = canRead(subscription, "ACCOUNTANT");
  const manageAccountants = canWrite(subscription, "ACCOUNTANT");
  const activeTab = showAccountants ? tab : "teachers";

  return (
    <div>
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-2xl font-display font-bold text-primary">Staff Accounts</h1>
          <p className="text-sm text-gray-500 mt-1">Manage teaching and non-teaching staff accounts</p>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex gap-1 border border-slate-200 bg-white rounded-lg p-1 mb-5 w-fit">
        <button
          aria-pressed={activeTab === "teachers"} onClick={() => setTab("teachers")}
          className={`px-4 py-2 rounded-md text-sm font-medium transition-colors ${activeTab === "teachers" ? "bg-[#e4f2ee] text-teal-800 font-semibold" : "text-slate-600 hover:bg-[#e4f2ee] hover:text-teal-800"}`}
        >
          Teachers
        </button>
        {showAccountants && <button
          aria-pressed={activeTab === "accountants"} onClick={() => setTab("accountants")}
          className={`px-4 py-2 rounded-md text-sm font-medium transition-colors ${activeTab === "accountants" ? "bg-[#e4f2ee] text-teal-800 font-semibold" : "text-slate-600 hover:bg-[#e4f2ee] hover:text-teal-800"}`}
        >
          Accountants
        </button>}
      </div>

      {activeTab === "teachers" ? <TeachersTab /> : <AccountantsTab canManage={manageAccountants} />}
    </div>
  );
}

// ─── Teachers Tab ───────────────────────────────────────

function TeachersTab() {
  const confirm = useConfirm();
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [showInactive, setShowInactive] = useState(false);
  const [teacherSearch, setTeacherSearch] = useState("");
  const [resetPasswordId, setResetPasswordId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState({ name: "", nameNp: "", phone: "", email: "" });

  const { data, isLoading: loading, error: teachersError, mutate: fetchTeachers } = useSWR<Teacher[]>(
    showInactive ? "/teachers/all" : "/teachers",
    { onError: (error) => console.error(error) }
  );
  const teachers = data ?? [];
  const visibleTeachers = teachers.filter(teacher => [teacher.name, teacher.email, teacher.phone].some(value => value?.toLowerCase().includes(teacherSearch.trim().toLowerCase())));

  const resetForm = () => { setForm({ name: "", nameNp: "", phone: "", email: "" }); setShowForm(false); setEditingId(null); };

  const handleAdd = async () => {
    if (!form.name.trim() || !form.email.trim()) {
      toast.error("Name and email are required");
      return;
    }
    setCreating(true);
    try {
      const { setupEmailSent } = await api.post<{ setupEmailSent: boolean }>("/teachers", {
        name: form.name.trim(),
        nameNp: form.nameNp.trim() || undefined,
        phone: form.phone.trim() || undefined,
        email: form.email.trim(),
      });
      notifySetupEmailResult(setupEmailSent);
      resetForm();
      void fetchTeachers();
    } catch (err) {
      toast.error(getErrorMessage(err, "Could not add the teacher"));
    } finally {
      setCreating(false);
    }
  };

  const handleStartEdit = (t: Teacher) => {
    setEditingId(t.id);
    setForm({ name: t.name, nameNp: t.nameNp || "", phone: t.phone || "", email: t.email || loginEmailOf(t.user) || "" });
    setShowForm(true);
  };

  const handleUpdate = async () => {
    if (!editingId || !form.name.trim()) return;
    try {
      await api.put(`/teachers/${editingId}`, { name: form.name.trim(), nameNp: form.nameNp.trim() || null, phone: form.phone.trim() || null, email: form.email.trim() || undefined });
      toast.success("Updated"); resetForm(); fetchTeachers();
    } catch (e) { toast.error(getErrorMessage(e)); }
  };

  const handleDeactivate = async (id: string, name: string) => {
    if (!await confirm({ title: "Deactivate teacher", message: `${name} will be deactivated and will not be able to log in.`, confirmLabel: "Deactivate", variant: "warning" })) return;
    try { await api.delete(`/teachers/${id}`); toast.success(`${name} deactivated`); fetchTeachers(); } catch (e) { toast.error(getErrorMessage(e)); }
  };

  const handleReactivate = async (id: string) => {
    try { await api.put(`/teachers/${id}`, { isActive: true }); toast.success("Reactivated"); fetchTeachers(); } catch (e) { toast.error(getErrorMessage(e)); }
  };

  // Irreversible; only offered for a deactivated teacher (the server checks too).
  const handlePermanentDelete = async (id: string, name: string) => {
    const message = [
      `${name} will be removed for good, with their class and subject assignments.`,
      "Marks they entered, and homework, notices and photos they posted, stay. Their login stays locked.",
      "This cannot be undone.",
    ].join("\n");
    if (!await confirm({ title: "Delete permanently", message, confirmLabel: "Delete permanently", variant: "danger", typeToConfirm: "delete permanently" })) return;
    try { await api.delete(`/teachers/${id}/permanent`, { confirm: "delete permanently" }); toast.success(`${name} permanently deleted`); fetchTeachers(); } catch (e) { toast.error(getErrorMessage(e)); }
  };

  const resetTarget = teachers.find(teacher => teacher.id === resetPasswordId);

  if (loading) return <div className="card"><DataState kind="loading" title="Loading staff accounts…"/></div>;
  if (teachersError) return <div className="card"><DataState kind="error" title="Could not load teachers" retry={() => void fetchTeachers()}/></div>;

  return (
    <div>
      <div className="card flex flex-wrap items-center justify-between gap-3 p-3 mb-4">
        <input type="search" aria-label="Search teachers" placeholder="Search teachers" className="input max-w-xs" value={teacherSearch} onChange={event => setTeacherSearch(event.target.value)}/>
        <label className="flex items-center gap-2 text-xs text-gray-500 cursor-pointer">
          <input type="checkbox" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} className="rounded" />
          Show inactive
        </label>
        <button onClick={() => { resetForm(); setShowForm(true); }} className="btn-primary text-sm">
          <Plus size={16} /> Add Teacher
        </button>
      </div>

      {/* Add/Edit Form */}
      {showForm && (
        <div className="card p-5 mb-6">
          <h2 className="font-semibold text-primary mb-3">{editingId ? "Edit Teacher" : "Add New Teacher"}</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mb-4">
            <div>
              <label className="label">Name *</label>
              <input className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Full name" />
            </div>
            <div>
              <label className="label">Name (Nepali)</label>
              <input className="input" value={form.nameNp} onChange={(e) => setForm({ ...form, nameNp: e.target.value })} placeholder="पूरा नाम" />
            </div>
            <div>
              <label className="label">Email * (used for login)</label>
              <input className="input" type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value.toLowerCase() })} placeholder="teacher@school.edu.np" />
            </div>
            <div>
              <label className="label">Phone</label>
              <input className="input" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} placeholder="98XXXXXXXX" />
            </div>
          </div>
          {!editingId && <p className="mb-4 text-sm text-gray-600">The teacher will receive a 48-hour setup link to choose their password.</p>}
          <div className="flex gap-2">
            <button onClick={editingId ? handleUpdate : handleAdd} disabled={creating} className="btn-primary text-sm">{editingId ? "Save Changes" : creating ? "Adding…" : "Add Teacher"}</button>
            <button onClick={resetForm} className="btn-ghost text-sm"><X size={14} /> Cancel</button>
          </div>
        </div>
      )}

      {resetTarget && !resetTarget.user?.staffPasswordSetupPending && (
        <TeacherAccountForm
          key={resetTarget.id}
          teacher={resetTarget}
          onClose={() => setResetPasswordId(null)}
          onSaved={() => void fetchTeachers()}
        />
      )}

      {/* Teachers Table */}
      <div className="card overflow-hidden">
        {/* Mobile: one card per teacher (the table needs ~930px). */}
        <div className="md:hidden divide-y divide-gray-100">
          {visibleTeachers.map((t) => {
            const summary = buildAssignmentSummary(t.assignments);
            return (
              <div key={t.id} className={`p-4 ${!t.isActive ? "opacity-50" : ""}`}>
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="font-medium text-primary">
                      {t.name}
                      {t.nameNp && <span className="text-xs text-gray-400 ml-2">{t.nameNp}</span>}
                    </div>
                    <div className="text-sm text-gray-600 break-all mt-0.5">{staffDisplayEmail(t.user, t.email)}</div>
                    {t.phone && <div className="text-xs text-gray-500 mt-0.5">{t.phone}</div>}
                  </div>
                  <StaffAccountStatus active={t.isActive} pending={t.user?.staffPasswordSetupPending} />
                </div>
                {summary.length === 0 ? (
                  <p className="text-xs text-gray-400 mt-2">No assignments</p>
                ) : (
                  <div className="space-y-1.5 mt-2">
                    {summary.map((entry, idx) => (
                      <div key={idx}>
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-xs font-semibold px-1.5 py-0.5 bg-primary/10 text-primary rounded">{entry.label}</span>
                          {entry.isClassTeacher && <span className="text-[10px] px-1.5 py-0.5 bg-amber-50 text-amber-700 rounded font-medium">Class Teacher</span>}
                        </div>
                        {entry.subjects.length > 0 && <p className="text-[11px] text-gray-500 mt-0.5 ml-1">{entry.subjects.join(", ")}</p>}
                      </div>
                    ))}
                  </div>
                )}
                <div className="flex items-center justify-end gap-1 mt-1 -mb-1">
                  <button onClick={() => handleStartEdit(t)} className="p-1.5 hover:bg-surface rounded text-gray-400 hover:text-primary" aria-label="Edit"><Edit2 size={16} /></button>
                  {t.user?.staffPasswordSetupPending ? (
                    t.isActive && t.user.isActive && <ResendStaffSetupButton path={`/teachers/${t.id}/setup-email`} onRefresh={() => void fetchTeachers()} />
                  ) : (
                    <button type="button" onClick={() => setResetPasswordId(t.id)} className="p-1.5 hover:bg-amber-50 rounded text-gray-400 hover:text-amber-600" aria-label={t.user ? "Reset password" : "Create login account"}>
                      <KeyRound size={16} aria-hidden="true" />
                    </button>
                  )}
                  {t.isActive ? (
                    <button onClick={() => handleDeactivate(t.id, t.name)} className="p-1.5 hover:bg-red-50 rounded text-gray-400 hover:text-red-600" aria-label="Deactivate"><UserX size={16} /></button>
                  ) : (
                    <>
                      <button onClick={() => handleReactivate(t.id)} className="p-1.5 hover:bg-emerald-50 rounded text-gray-400 hover:text-emerald-600" aria-label="Reactivate"><UserCheck size={16} /></button>
                      <button onClick={() => handlePermanentDelete(t.id, t.name)} className="p-1.5 hover:bg-red-50 rounded text-gray-400 hover:text-red-600" aria-label="Delete permanently"><Trash2 size={16} /></button>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        <div className="overflow-x-auto hidden md:block"><table className="w-full text-sm">
          <thead>
            <tr className="table-header">
              <th className="text-left px-5 py-3">#</th>
              <th className="text-left px-5 py-3">Name</th>
              <th className="text-left px-5 py-3">Login Email</th>
              <th className="text-left px-5 py-3">Phone</th>
              <th className="text-left px-5 py-3">Assignments</th>
              <th className="text-center px-5 py-3">Status</th>
              <th className="text-right px-5 py-3">Actions</th>
            </tr>
          </thead>
          <tbody>
            {visibleTeachers.map((t, i) => {
              const summary = buildAssignmentSummary(t.assignments);
              return (
                <tr key={t.id} className={`border-t border-gray-100 ${!t.isActive ? "opacity-50" : "hover:bg-surface"}`}>
                  <td className="px-5 py-3 text-gray-400">{i + 1}</td>
                  <td className="px-5 py-3">
                    <div>
                      <span className="font-medium text-primary">{t.name}</span>
                      {t.nameNp && <span className="text-xs text-gray-400 ml-2">{t.nameNp}</span>}
                    </div>
                  </td>
                  <td className="px-5 py-3 text-gray-600">{staffDisplayEmail(t.user, t.email)}</td>
                  <td className="px-5 py-3 text-gray-600">{t.phone || "—"}</td>
                  <td className="px-5 py-3">
                    {summary.length === 0 ? (
                      <span className="text-xs text-gray-400">No assignments</span>
                    ) : (
                      <div className="space-y-1.5">
                        {summary.map((entry, idx) => (
                          <div key={idx}>
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="text-xs font-semibold px-1.5 py-0.5 bg-primary/10 text-primary rounded">{entry.label}</span>
                              {entry.isClassTeacher && <span className="text-[10px] px-1.5 py-0.5 bg-amber-50 text-amber-700 rounded font-medium">Class Teacher</span>}
                            </div>
                            {entry.subjects.length > 0 && <p className="text-[11px] text-gray-500 mt-0.5 ml-1">{entry.subjects.join(", ")}</p>}
                          </div>
                        ))}
                      </div>
                    )}
                  </td>
                  <td className="px-5 py-3 text-center">
                    <StaffAccountStatus active={t.isActive} pending={t.user?.staffPasswordSetupPending} />
                  </td>
                  <td className="px-5 py-3 text-right">
                    <div className="flex items-center justify-end gap-1">
                      <button onClick={() => handleStartEdit(t)} className="p-1.5 hover:bg-surface rounded text-gray-400 hover:text-primary" title="Edit"><Edit2 size={14} /></button>
                      {t.user?.staffPasswordSetupPending ? (
                        t.isActive && t.user.isActive && <ResendStaffSetupButton path={`/teachers/${t.id}/setup-email`} onRefresh={() => void fetchTeachers()} />
                      ) : (
                        <button type="button" onClick={() => setResetPasswordId(t.id)} className="p-1.5 hover:bg-amber-50 rounded text-gray-400 hover:text-amber-600" aria-label={t.user ? "Reset password" : "Create login account"}>
                          <KeyRound size={16} aria-hidden="true" />
                        </button>
                      )}
                      {t.isActive ? (
                        <button onClick={() => handleDeactivate(t.id, t.name)} className="p-1.5 hover:bg-red-50 rounded text-gray-400 hover:text-red-600" title="Deactivate"><UserX size={14} /></button>
                      ) : (
                        <>
                          <button onClick={() => handleReactivate(t.id)} className="p-1.5 hover:bg-emerald-50 rounded text-gray-400 hover:text-emerald-600" title="Reactivate"><UserCheck size={14} /></button>
                          <button onClick={() => handlePermanentDelete(t.id, t.name)} className="p-1.5 hover:bg-red-50 rounded text-gray-400 hover:text-red-600" title="Delete permanently"><Trash2 size={14} /></button>
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table></div>
        {visibleTeachers.length === 0 && <DataState kind="empty" title="No teachers found" detail={teacherSearch.trim() ? "Try a different name, email or phone." : "Use Add Teacher to create an account."}/>}
      </div>
    </div>
  );
}

// ─── Accountants Tab ────────────────────────────────────

function AccountantsTab({ canManage }: { canManage: boolean }) {
  const { data: staff = [], isLoading: loading, error: loadError, mutate: fetchStaff } = useSWR<StaffUser[]>("/staff");
  const [showCreate, setShowCreate] = useState(false);
  const [email, setEmail] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [resetId, setResetId] = useState<string | null>(null);
  const [resetPw, setResetPw] = useState("");

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true); setError("");
    try {
      const { setupEmailSent } = await api.post<{ setupEmailSent: boolean }>("/staff", { email: email.trim() });
      setEmail("");
      setShowCreate(false);
      void fetchStaff();
      notifySetupEmailResult(setupEmailSent);
    } catch (err) { setError(getErrorMessage(err, "Failed to create account")); } finally { setSaving(false); }
  };

  const handleToggle = async (id: string) => {
    try { await api.put(`/staff/${id}/toggle`, {}); fetchStaff(); } catch (err) { toast.error(getErrorMessage(err)); }
  };

  const handleResetPassword = async (id: string) => {
    if (!resetPw || resetPw.length < 6) { toast.error("Password must be at least 6 characters"); return; }
    try {
      await api.put(`/staff/${id}/reset-password`, { password: resetPw });
      setResetId(null); setResetPw(""); toast.success("Password reset successfully");
    } catch (err) { toast.error(getErrorMessage(err)); }
  };

  if (loading) return <div className="card"><DataState kind="loading" title="Loading staff accounts…"/></div>;
  if (loadError) return (
    <div className="card"><DataState kind="error" title="Could not load accountant accounts" retry={() => void fetchStaff()}/></div>
  );

  return (
    <div>
      {!canManage && <p className="mb-4 text-sm text-slate-600">Historical accountant accounts are view-only. Renew or upgrade to manage them.</p>}
      {canManage && <div className="flex items-center justify-end mb-4">
        <button onClick={() => setShowCreate(!showCreate)} className="btn-primary text-sm">
          <Plus size={16} /> Add Accountant
        </button>
      </div>}

      {canManage && showCreate && (
        <form method="post" onSubmit={handleCreate} className="card p-5 mb-6 space-y-4">
          <h2 className="font-semibold text-primary">Create Accountant Account</h2>
          {error && <p role="alert" className="text-red-700 text-sm">{error}</p>}
          <label className="block max-w-sm text-sm font-medium text-gray-700">
            Login email
            <input required type="email" className="input mt-1" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="accountant@school.edu.np" />
          </label>
          <p className="text-sm text-gray-600">The accountant will receive a 48-hour setup link to choose their password.</p>
          <div className="flex gap-2">
            <button type="submit" disabled={saving} className="btn-primary text-sm">{saving ? "Creating..." : "Create Account"}</button>
            <button type="button" disabled={saving} onClick={() => { setShowCreate(false); setError(""); setEmail(""); }} className="btn-ghost text-sm"><X size={14} /> Cancel</button>
          </div>
        </form>
      )}

      {staff.length === 0 ? (
        <div className="card p-10 text-center">
          <UserCheck size={40} className="mx-auto text-gray-300 mb-3" />
          <p className="text-gray-500">No accountant accounts yet.</p>
          {canManage && <p className="text-sm text-gray-400 mt-1">Click &quot;Add Accountant&quot; to create one.</p>}
        </div>
      ) : (
        <div className="card overflow-hidden">
          {/* Mobile: one card per account. */}
          <div className="md:hidden divide-y divide-gray-100">
            {staff.map((user) => (
              <div key={user.id} className={`p-4 ${!user.isActive ? "opacity-50" : ""}`}>
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="font-medium text-primary break-all">{staffDisplayEmail(user)}</div>
                    <div className="text-xs text-gray-500 mt-0.5">Created {new Date(user.createdAt).toLocaleDateString()}</div>
                  </div>
                  <StaffAccountStatus active={user.isActive} pending={user.staffPasswordSetupPending} />
                </div>
                {canManage && <div className="flex items-center justify-end gap-1 mt-1 -mb-1">
                  {user.staffPasswordSetupPending ? (
                    user.isActive && <ResendStaffSetupButton path={`/staff/${user.id}/setup-email`} onRefresh={() => void fetchStaff()} />
                  ) : (
                    <button type="button" onClick={() => { setResetId(resetId === user.id ? null : user.id); setResetPw(""); }} className="p-1.5 hover:bg-amber-50 rounded text-gray-400 hover:text-amber-600" aria-label="Reset password"><KeyRound size={16} aria-hidden="true" /></button>
                  )}
                  <button onClick={() => handleToggle(user.id)}
                    className={`p-1.5 rounded ${user.isActive ? "hover:bg-red-50 text-gray-400 hover:text-red-600" : "hover:bg-emerald-50 text-gray-400 hover:text-emerald-600"}`}
                    aria-label={user.isActive ? "Deactivate" : "Activate"}>
                    {user.isActive ? <ShieldOff size={16} /> : <Shield size={16} />}
                  </button>
                </div>}
              </div>
            ))}
          </div>

          <div className="overflow-x-auto hidden md:block"><table className="w-full text-sm">
            <thead>
              <tr className="table-header">
                <th className="text-left px-5 py-3">#</th>
                <th className="text-left px-5 py-3">Email</th>
                <th className="text-center px-5 py-3">Status</th>
                <th className="text-left px-5 py-3">Created</th>
                {canManage && <th className="text-right px-5 py-3">Actions</th>}
              </tr>
            </thead>
            <tbody>
              {staff.map((user, i) => (
                <tr key={user.id} className={`border-t border-gray-100 ${!user.isActive ? "opacity-50" : "hover:bg-surface"}`}>
                  <td className="px-5 py-3 text-gray-400">{i + 1}</td>
                  <td className="px-5 py-3 font-medium text-primary">{staffDisplayEmail(user)}</td>
                  <td className="px-5 py-3 text-center">
                    <StaffAccountStatus active={user.isActive} pending={user.staffPasswordSetupPending} />
                  </td>
                  <td className="px-5 py-3 text-gray-500">{new Date(user.createdAt).toLocaleDateString()}</td>
                  {canManage && <td className="px-5 py-3 text-right">
                    <div className="flex items-center justify-end gap-1">
                      {user.staffPasswordSetupPending ? (
                        user.isActive && <ResendStaffSetupButton path={`/staff/${user.id}/setup-email`} onRefresh={() => void fetchStaff()} />
                      ) : (
                        <button type="button" onClick={() => { setResetId(resetId === user.id ? null : user.id); setResetPw(""); }} className="p-1.5 hover:bg-amber-50 rounded text-gray-400 hover:text-amber-600" aria-label="Reset password">
                          <KeyRound size={14} aria-hidden="true" />
                        </button>
                      )}
                      <button
                        onClick={() => handleToggle(user.id)}
                        className={`p-1.5 rounded ${user.isActive ? "hover:bg-red-50 text-gray-400 hover:text-red-600" : "hover:bg-emerald-50 text-gray-400 hover:text-emerald-600"}`}
                        title={user.isActive ? "Deactivate" : "Activate"}
                      >
                        {user.isActive ? <ShieldOff size={14} /> : <Shield size={14} />}
                      </button>
                    </div>
                  </td>}
                </tr>
              ))}
            </tbody>
          </table></div>
          {canManage && resetId && (
            <div className="px-4 sm:px-5 py-3 bg-amber-50 border-t border-amber-200 flex flex-wrap items-center gap-3">
              <span className="text-sm text-amber-700">New password for {staffDisplayEmail(staff.find(s => s.id === resetId))}:</span>
              <input type="password" value={resetPw} onChange={(e) => setResetPw(e.target.value)} placeholder="Min 6 characters" className="input w-full sm:w-48 text-sm" />
              <button onClick={() => handleResetPassword(resetId)} className="btn-primary text-xs">Reset</button>
              <button onClick={() => { setResetId(null); setResetPw(""); }} className="btn-ghost text-xs"><X size={12} /></button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
