"use client";
import { useState } from "react";
import useSWR from "swr";
import { api, getErrorMessage } from "@/lib/api";
import toast from "react-hot-toast";
import { Plus, Edit2, X, KeyRound, UserCheck, UserX } from "lucide-react";
import { useConfirm } from "@/components/ui/ConfirmDialog";
import { notifySetupEmailResult, ResendStaffSetupButton, StaffAccountStatus } from "./StaffSetupControls";
import TeacherAccountForm from "./TeacherAccountForm";
import { loginEmailOf, staffDisplayEmail } from "./staffDisplayEmail";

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

function buildAssignmentSummary(assignments: Assignment[]): { label: string; isClassTeacher: boolean; subjects: string[] }[] {
  if (!assignments || assignments.length === 0) return [];

  const sectionMap = new Map<
    string,
    { label: string; isClassTeacher: boolean; subjects: string[] }
  >();

  for (const a of assignments) {
    const key = `${a.section.grade.name}-${a.section.name}`;
    const existing = sectionMap.get(key);

    if (existing) {
      if (a.isClassTeacher) existing.isClassTeacher = true;
      if (a.subject) existing.subjects.push(a.subject.name);
    } else {
      sectionMap.set(key, {
        label: key,
        isClassTeacher: a.isClassTeacher,
        subjects: a.subject ? [a.subject.name] : [],
      });
    }
  }

  return Array.from(sectionMap.values());
}

export default function AdminTeachersPage() {
  const confirm = useConfirm();
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [showInactive, setShowInactive] = useState(false);
  const [resetPasswordId, setResetPasswordId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState({
    name: "", nameNp: "", phone: "", email: "",
  });

  const { data, isLoading: loading, mutate: fetchTeachers } = useSWR<Teacher[]>(
    showInactive ? "/teachers/all" : "/teachers",
    { onError: (error) => console.error(error) }
  );
  const teachers = data ?? [];

  const resetForm = () => {
    setForm({ name: "", nameNp: "", phone: "", email: "" });
    setShowForm(false);
    setEditingId(null);
  };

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
    setForm({
      name: t.name,
      nameNp: t.nameNp || "",
      phone: t.phone || "",
      // loginEmailOf, not user.email — a deactivated teacher with no email on
      // the record would otherwise prefill the raw `deleted_<id>_` address and
      // save it straight back.
      email: t.email || loginEmailOf(t.user) || "",
    });
    setShowForm(true);
  };

  const handleUpdate = async () => {
    if (!editingId || !form.name.trim()) return;
    try {
      await api.put(`/teachers/${editingId}`, {
        name: form.name.trim(),
        nameNp: form.nameNp.trim() || null,
        phone: form.phone.trim() || null,
        email: form.email.trim() || undefined,
      });
      toast.success("Updated");
      resetForm();
      fetchTeachers();
    } catch (e) { toast.error(getErrorMessage(e)); }
  };

  const handleDeactivate = async (id: string, name: string) => {
    if (!await confirm({ title: "Deactivate teacher", message: `${name} will be deactivated and will not be able to log in.`, confirmLabel: "Deactivate", variant: "warning" })) return;
    try {
      await api.delete(`/teachers/${id}`);
      toast.success(`${name} deactivated`);
      fetchTeachers();
    } catch (e) { toast.error(getErrorMessage(e)); }
  };

  const handleReactivate = async (id: string) => {
    try {
      await api.put(`/teachers/${id}`, { isActive: true });
      toast.success("Reactivated");
      fetchTeachers();
    } catch (e) { toast.error(getErrorMessage(e)); }
  };

  const resetTarget = teachers.find(teacher => teacher.id === resetPasswordId);

  if (loading) return <div className="card p-8 text-center text-gray-400">Loading...</div>;

  return (
    <div>
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-2xl font-display font-bold text-primary">Teachers</h1>
          <p className="text-sm text-gray-500 mt-1">{teachers.length} teacher{teachers.length !== 1 ? "s" : ""}</p>
        </div>
        <div className="flex gap-2">
          <label className="flex items-center gap-2 text-xs text-gray-500 cursor-pointer">
            <input type="checkbox" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} className="rounded" />
            Show inactive
          </label>
          <button onClick={() => { resetForm(); setShowForm(true); }} className="btn-primary text-sm">
            <Plus size={16} /> Add Teacher
          </button>
        </div>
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
            <button onClick={editingId ? handleUpdate : handleAdd} disabled={creating} className="btn-primary text-sm">
              {editingId ? "Save Changes" : creating ? "Adding…" : "Add Teacher"}
            </button>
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
          {teachers.map((t) => {
            const summary = buildAssignmentSummary(t.assignments);
            return (
              <div key={t.id} className={`p-4 ${!t.isActive ? "opacity-50" : ""}`}>
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="font-medium text-primary">
                      {t.name}
                      {t.nameNp && <span className="text-xs text-gray-400 ml-2">{t.nameNp}</span>}
                    </div>
                    <div className="text-sm text-gray-600 break-all mt-0.5">
                      {t.user ? staffDisplayEmail(t.user) : (
                        <>
                          <span className="text-gray-400 italic">{t.email || "—"}</span>
                          <span className="block text-[10px] mt-0.5 px-1.5 py-0.5 bg-amber-50 text-amber-700 rounded font-medium w-fit">
                            No login account
                          </span>
                        </>
                      )}
                    </div>
                    {t.phone && <div className="text-xs text-gray-500 mt-0.5">{t.phone}</div>}
                  </div>
                  <div className="shrink-0 text-right">
                    <StaffAccountStatus active={t.isActive} pending={t.user?.staffPasswordSetupPending} />
                    {t.isActive && t.user && !t.user.isActive && (
                      <span className="block text-[10px] mt-1 px-1.5 py-0.5 bg-amber-50 text-amber-700 rounded font-medium">
                        Sign-in disabled
                      </span>
                    )}
                  </div>
                </div>
                {summary.length === 0 ? (
                  <p className="text-xs text-gray-400 mt-2">No assignments</p>
                ) : (
                  <div className="space-y-1.5 mt-2">
                    {summary.map((entry, idx) => (
                      <div key={idx}>
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-xs font-semibold px-1.5 py-0.5 bg-primary/10 text-primary rounded">{entry.label}</span>
                          {entry.isClassTeacher && (
                            <span className="text-[10px] px-1.5 py-0.5 bg-amber-50 text-amber-700 rounded font-medium">Class Teacher</span>
                          )}
                        </div>
                        {entry.subjects.length > 0 && (
                          <p className="text-[11px] text-gray-500 mt-0.5 ml-1">{entry.subjects.join(", ")}</p>
                        )}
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
                    <button onClick={() => handleReactivate(t.id)} className="p-1.5 hover:bg-emerald-50 rounded text-gray-400 hover:text-emerald-600" aria-label="Reactivate"><UserCheck size={16} /></button>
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
            {teachers.map((t, i) => {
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
                  <td className="px-5 py-3 text-gray-600">
                    {t.user ? staffDisplayEmail(t.user) : (
                      // No account at all. Showing the teacher's contact address
                      // bare used to make these records look perfectly normal.
                      <div>
                        <span className="text-gray-400 italic">{t.email || "—"}</span>
                        <span className="block text-[10px] mt-0.5 px-1.5 py-0.5 bg-amber-50 text-amber-700 rounded font-medium w-fit">
                          No login account
                        </span>
                      </div>
                    )}
                  </td>
                  <td className="px-5 py-3 text-gray-600">{t.phone || "—"}</td>
                  <td className="px-5 py-3">
                    {summary.length === 0 ? (
                      <span className="text-xs text-gray-400">No assignments</span>
                    ) : (
                      <div className="space-y-1.5">
                        {summary.map((entry, idx) => (
                          <div key={idx}>
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="text-xs font-semibold px-1.5 py-0.5 bg-primary/10 text-primary rounded">
                                {entry.label}
                              </span>
                              {entry.isClassTeacher && (
                                <span className="text-[10px] px-1.5 py-0.5 bg-amber-50 text-amber-700 rounded font-medium">Class Teacher</span>
                              )}
                            </div>
                            {entry.subjects.length > 0 && (
                              <p className="text-[11px] text-gray-500 mt-0.5 ml-1">{entry.subjects.join(", ")}</p>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </td>
                  <td className="px-5 py-3 text-center">
                    <StaffAccountStatus active={t.isActive} pending={t.user?.staffPasswordSetupPending} />
                    {/* The teacher record and the login account are separate rows
                        and can drift apart — an active teacher whose account is
                        disabled reads "Active" but cannot sign in. */}
                    {t.isActive && t.user && !t.user.isActive && (
                      <span className="block text-[10px] mt-1 px-1.5 py-0.5 bg-amber-50 text-amber-700 rounded font-medium w-fit mx-auto">
                        Sign-in disabled
                      </span>
                    )}
                  </td>
                  <td className="px-5 py-3 text-right">
                    <div className="flex items-center justify-end gap-1">
                      <button onClick={() => handleStartEdit(t)} className="p-1.5 hover:bg-surface rounded text-gray-400 hover:text-primary" title="Edit">
                        <Edit2 size={14} />
                      </button>
                      {t.user?.staffPasswordSetupPending ? (
                        t.isActive && t.user.isActive && <ResendStaffSetupButton path={`/teachers/${t.id}/setup-email`} onRefresh={() => void fetchTeachers()} />
                      ) : (
                        <button type="button" onClick={() => setResetPasswordId(t.id)} className="p-1.5 hover:bg-amber-50 rounded text-gray-400 hover:text-amber-600" aria-label={t.user ? "Reset password" : "Create login account"}>
                          <KeyRound size={16} aria-hidden="true" />
                        </button>
                      )}
                      {t.isActive ? (
                        <button onClick={() => handleDeactivate(t.id, t.name)} className="p-1.5 hover:bg-red-50 rounded text-gray-400 hover:text-red-600" title="Deactivate">
                          <UserX size={14} />
                        </button>
                      ) : (
                        <button onClick={() => handleReactivate(t.id)} className="p-1.5 hover:bg-emerald-50 rounded text-gray-400 hover:text-emerald-600" title="Reactivate">
                          <UserCheck size={14} />
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table></div>
        {teachers.length === 0 && <div className="p-8 text-center text-gray-400">No teachers. Add one above.</div>}
      </div>
    </div>
  );
}
