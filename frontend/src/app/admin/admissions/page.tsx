"use client";
import { BS_MONTH_NAMES, getCurrentBSMonthName } from "@/lib/bsDate";
import { Suspense, useState, useEffect } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import useSWR from "swr";
import { api } from "@/lib/api";
import toast from "react-hot-toast";
import { Plus, Check, X, UserPlus, Trash2 } from "lucide-react";
import StudentPhotoPicker from "@/components/StudentPhotoPicker";
import BSDatePicker from "@/components/ui/BSDatePicker";
import { useConfirm } from "@/components/ui/ConfirmDialog";
import { useGrades } from "@/hooks/useReferenceData";

interface Admission {
  id: string;
  studentName: string;
  studentNameNp?: string;
  dateOfBirth?: string;
  gender?: string;
  fatherName?: string;
  motherName?: string;
  guardianName?: string;
  guardianPhone?: string;
  address?: string;
  previousSchool?: string;
  status: string;
  remarks?: string;
  appliedDate: string;
  reviewedDate?: string;
  applyingForGrade: { id: string; name: string };
  academicYear: { yearBS: string };
  reviewedBy?: { email: string };
}

const statusColors: Record<string, string> = {
  PENDING: "bg-amber-50 text-amber-700",
  APPROVED: "bg-blue-50 text-blue-700",
  REJECTED: "bg-red-50 text-red-600",
  ENROLLED: "bg-emerald-50 text-emerald-700",
};

export default function AdmissionPage() {
  return <Suspense fallback={<p className="text-sm text-slate-600">Loading admissions…</p>}><Admissions /></Suspense>;
}

function Admissions() {
  const confirm = useConfirm();
  const { activeYear, grades, loading } = useGrades();
  const filter = useSearchParams().get("status") ?? "";
  const filterStatus = Object.hasOwn(statusColors, filter) ? filter : "";
  const pathname = usePathname();
  const router = useRouter();
  const { data: admissionsData, error: admissionsError, isLoading: loadingAdmissions, mutate: reloadAdmissions } = useSWR<Admission[]>(
    activeYear ? `/admissions?academicYearId=${activeYear.id}` : null
  );
  const allAdmissions = admissionsData ?? [];
  const admissions = filterStatus ? allAdmissions.filter(admission => admission.status === filterStatus) : allAdmissions;
  const [photo, setPhoto] = useState("");
  const [processingPhoto, setProcessingPhoto] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [feeStartMonth, setFeeStartMonth] = useState(getCurrentBSMonthName);
  const [enrollingId, setEnrollingId] = useState<string | null>(null);
  const [enrollSectionId, setEnrollSectionId] = useState("");
  const [enrollGradeId, setEnrollGradeId] = useState("");

  const [form, setForm] = useState({
    studentName: "", studentNameNp: "", dateOfBirth: "", gender: "",
    fatherName: "", motherName: "", guardianName: "", guardianPhone: "",
    address: "", previousSchool: "", applyingForGradeId: "", appliedDate: "", remarks: "",
  });

  const handleFilterChange = (status: string) => {
    router.replace(status ? `${pathname}?status=${status}` : pathname, { scroll: false });
  };

  const resetForm = () => {
    setPhoto("");
    setProcessingPhoto(false);
    setForm({
      studentName: "", studentNameNp: "", dateOfBirth: "", gender: "",
      fatherName: "", motherName: "", guardianName: "", guardianPhone: "",
      address: "", previousSchool: "", applyingForGradeId: "", appliedDate: "", remarks: "",
    });
    setShowForm(false);
  };

  const handleSubmit = async () => {
    if (processingPhoto || submitting) return;
    if (!form.studentName.trim() || !form.applyingForGradeId || !form.appliedDate || !activeYear) {
      toast.error("Student name, grade, and applied date are required");
      return;
    }
    setSubmitting(true);
    try {
      await api.post("/admissions", {
        photo: photo || undefined,
        studentName: form.studentName.trim(),
        studentNameNp: form.studentNameNp.trim() || undefined,
        dateOfBirth: form.dateOfBirth || undefined,
        gender: form.gender || undefined,
        fatherName: form.fatherName.trim() || undefined,
        motherName: form.motherName.trim() || undefined,
        guardianName: form.guardianName.trim() || undefined,
        guardianPhone: form.guardianPhone.trim() || undefined,
        address: form.address.trim() || undefined,
        previousSchool: form.previousSchool.trim() || undefined,
        applyingForGradeId: form.applyingForGradeId,
        academicYearId: activeYear.id,
        appliedDate: form.appliedDate,
        remarks: form.remarks.trim() || undefined,
      });
      toast.success("Admission application created");
      resetForm();
      reloadAdmissions();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not submit the application.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleApprove = async (id: string) => {
    try {
      await api.post(`/admissions/${id}/approve`, {
        reviewedDate: new Date().toISOString().split("T")[0],
      });
      toast.success("Admission approved");
      reloadAdmissions();
    } catch (err: any) { toast.error(err.message); }
  };

  const handleApproveAll = async () => {
    const pending = admissions.filter((a) => a.status === "PENDING");
    if (pending.length === 0) return;
    for (const adm of pending) {
      await handleApprove(adm.id);
    }
  };

  const handleReject = async (id: string) => {
    const remarks = prompt("Reason for rejection (optional):");
    try {
      await api.post(`/admissions/${id}/reject`, {
        reviewedDate: new Date().toISOString().split("T")[0],
        remarks: remarks || undefined,
      });
      toast.success("Admission rejected");
      reloadAdmissions();
    } catch (err: any) { toast.error(err.message); }
  };

  const handleStartEnroll = (admission: Admission) => {
    setFeeStartMonth(getCurrentBSMonthName());
    setEnrollingId(admission.id);
    setEnrollGradeId(admission.applyingForGrade.id);
    setEnrollSectionId("");
  };

  const handleEnroll = async () => {
    if (!enrollingId || !enrollSectionId) {
      toast.error("Select a section");
      return;
    }
    try {
      setSubmitting(true);
      const result = await api.post<{ studentId: string; message: string }>(`/admissions/${enrollingId}/enroll`, {
        sectionId: enrollSectionId, feeStartMonth,
      });
      toast.success(result.message);
      setEnrollingId(null);
      setEnrollSectionId("");
      reloadAdmissions();
    } catch (err: any) { toast.error(err.message); }
    finally { setSubmitting(false); }
  };

  const handleDelete = async (id: string) => {
    if (!await confirm({ title: "Delete application", message: "This admission application will be permanently deleted.", confirmLabel: "Delete", variant: "danger" })) return;
    try {
      await api.delete(`/admissions/${id}`);
      toast.success("Deleted");
      reloadAdmissions();
    } catch (err: any) { toast.error(err.message); }
  };

  const applicant = allAdmissions.find(a => a.id === enrollingId);
  const enrollGradeSections = grades.find((g) => g.id === enrollGradeId)?.sections || [];
  const counts = {
    all: allAdmissions.length,
    pending: allAdmissions.filter((a) => a.status === "PENDING").length,
    approved: allAdmissions.filter((a) => a.status === "APPROVED").length,
    enrolled: allAdmissions.filter((a) => a.status === "ENROLLED").length,
    rejected: allAdmissions.filter((a) => a.status === "REJECTED").length,
  };

  // Pagination
  const PAGE_SIZE = 20;
  const [currentPage, setCurrentPage] = useState(1);
  const isEnrolledView = filterStatus === "ENROLLED";

  // Group enrolled by grade
  const enrolledByGrade = isEnrolledView
    ? admissions.reduce<Record<string, Admission[]>>((acc, a) => {
        const grade = a.applyingForGrade.name;
        if (!acc[grade]) acc[grade] = [];
        acc[grade].push(a);
        return acc;
      }, {})
    : {};

  // Paginated list for non-enrolled views
  const totalPages = Math.ceil(admissions.length / PAGE_SIZE);
  const paginatedAdmissions = isEnrolledView
    ? admissions
    : admissions.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  // Reset page when filter changes
  useEffect(() => { setCurrentPage(1); }, [filterStatus]);

  if (loading || loadingAdmissions) return <div className="card p-8 text-center text-gray-400">Loading admissions…</div>;
  if (admissionsError && !admissionsData) return (
    <p role="alert" className="card p-5 text-sm text-red-700">
      Could not load admissions. <button onClick={() => void reloadAdmissions()} className="underline">Retry</button>
    </p>
  );

  return (
    <div>
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-2xl font-display font-bold text-primary">Admissions</h1>
          <p className="text-sm text-gray-500 mt-1">Manage new student admission applications</p>
        </div>
        <button disabled={submitting || processingPhoto} onClick={() => setShowForm(!showForm)} className="btn-primary text-xs">
          <Plus size={14} /> New Application
        </button>
      </div>

      {/* Application Form */}
      {showForm && (
        <div className="card p-5 mb-6">
          <div className="flex items-center justify-between mb-4">
            <h2 className="font-semibold text-primary">New Admission Application</h2>
            <button disabled={submitting} onClick={resetForm} className="text-gray-400 hover:text-gray-600"><X size={16} /></button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="label">Student Name (English) *</label>
              <input className="input" value={form.studentName} onChange={(e) => setForm({ ...form, studentName: e.target.value })} />
            </div>
            <div>
              <label className="label">Student Name (Nepali)</label>
              <input className="input" value={form.studentNameNp} onChange={(e) => setForm({ ...form, studentNameNp: e.target.value })} />
            </div>
            <div>
              <label className="label">Date of Birth</label>
              <BSDatePicker value={form.dateOfBirth} onChange={(date) => setForm({ ...form, dateOfBirth: date })} placeholder="2068/05/15" />
            </div>
            <div>
              <label className="label">Gender</label>
              <select className="input" value={form.gender} onChange={(e) => setForm({ ...form, gender: e.target.value })}>
                <option value="">Select</option>
                <option value="Male">Male</option>
                <option value="Female">Female</option>
                <option value="Other">Other</option>
              </select>
            </div>
            <div>
              <label className="label">Father&apos;s Name</label>
              <input className="input" value={form.fatherName} onChange={(e) => setForm({ ...form, fatherName: e.target.value })} />
            </div>
            <div>
              <label className="label">Mother&apos;s Name</label>
              <input className="input" value={form.motherName} onChange={(e) => setForm({ ...form, motherName: e.target.value })} />
            </div>
            <div>
              <label className="label">Guardian Name</label>
              <input className="input" value={form.guardianName} onChange={(e) => setForm({ ...form, guardianName: e.target.value })} />
            </div>
            <div>
              <label className="label">Guardian Phone</label>
              <input className="input" value={form.guardianPhone} onChange={(e) => setForm({ ...form, guardianPhone: e.target.value })} />
            </div>
            <div>
              <label className="label">Address</label>
              <input className="input" value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} />
            </div>
            <div>
              <label className="label">Previous School</label>
              <input className="input" value={form.previousSchool} onChange={(e) => setForm({ ...form, previousSchool: e.target.value })} />
            </div>
            <div>
              <label className="label">Applying for Grade *</label>
              <select className="input" value={form.applyingForGradeId} onChange={(e) => setForm({ ...form, applyingForGradeId: e.target.value })}>
                <option value="">Select Grade</option>
                {grades.map((g) => (<option key={g.id} value={g.id}>{g.name}</option>))}
              </select>
            </div>
            <div>
              <label className="label">Applied Date (BS) *</label>
              <BSDatePicker value={form.appliedDate} onChange={(date) => setForm({ ...form, appliedDate: date })} placeholder="2082/01/05" />
            </div>
          </div>
          <div className="mt-3">
            <StudentPhotoPicker photo={photo} onChange={setPhoto} disabled={submitting}
              processing={processingPhoto} onProcessing={setProcessingPhoto} />
          </div>
          <div className="mt-3">
            <label className="label">Remarks</label>
            <textarea className="input" value={form.remarks} onChange={(e) => setForm({ ...form, remarks: e.target.value })} placeholder="Optional notes" />
          </div>
          <div className="mt-3 flex justify-end">
            <button onClick={handleSubmit} disabled={processingPhoto || submitting} className="btn-primary text-sm">
              {submitting ? "Submitting…" : "Submit Application"}
            </button>
          </div>
        </div>
      )}

      {/* Status filter */}
      <div className="flex items-center gap-2 mb-4 flex-wrap">
        {[
          { key: "", label: `All (${counts.all})` },
          { key: "PENDING", label: `Pending (${counts.pending})` },
          { key: "APPROVED", label: `Approved (${counts.approved})` },
          { key: "ENROLLED", label: `Enrolled (${counts.enrolled})` },
          { key: "REJECTED", label: `Rejected (${counts.rejected})` },
        ].map((f) => (
          <button key={f.key} aria-pressed={filterStatus === f.key} onClick={() => handleFilterChange(f.key)}
            className={`px-3 py-1 rounded-md text-xs font-medium transition-all ${filterStatus === f.key ? "bg-primary text-white" : "bg-white border border-gray-200 text-gray-600 hover:border-primary"}`}>
            {f.label}
          </button>
        ))}
        {filterStatus === "PENDING" && counts.pending > 0 && (
          <button onClick={handleApproveAll} className="ml-auto btn-primary text-xs">
            <Check size={14} /> Approve All ({counts.pending})
          </button>
        )}
      </div>

      {applicant && (
        <section ref={node => { if (node && !node.contains(document.activeElement)) node.scrollIntoView({ block: "nearest" }); }} className="card mb-5 p-5 border border-blue-200">
          <div className="flex justify-between items-center mb-4">
            <div><h3 className="font-semibold text-primary">Enroll Student</h3>
              <p className="text-sm text-slate-600">{applicant.studentName} · {applicant.applyingForGrade.name} · {applicant.academicYear.yearBS} BS</p></div>
            <button disabled={submitting} aria-label="Close enrollment" onClick={() => setEnrollingId(null)}><X size={16}/></button>
          </div>
          <div className="grid gap-4 sm:grid-cols-[1fr_1fr_auto] items-end">
            <label className="label">Section
              <select className="input mt-1" disabled={submitting} value={enrollSectionId} onChange={e => setEnrollSectionId(e.target.value)}>
                <option value="">Select section</option>
                {enrollGradeSections.map(section => <option key={section.id} value={section.id}>{section.name}</option>)}
              </select>
            </label>
            <label className="label">Fee Start Month
              <select className="input mt-1" disabled={submitting} value={feeStartMonth} onChange={e => setFeeStartMonth(e.target.value)}>
                {BS_MONTH_NAMES.map(month => <option key={month}>{month}</option>)}
              </select>
            </label>
            <button onClick={handleEnroll} disabled={!enrollSectionId || submitting} className="btn-primary mb-1 text-sm">
              <UserPlus size={16}/> {submitting ? "Enrolling…" : "Enroll"}
            </button>
          </div>
          <p className="mt-3 text-sm text-slate-600">Fees begin in <strong>{feeStartMonth}</strong>. {feeStartMonth === BS_MONTH_NAMES[0] ? "Fees apply from the start of the school year." : "Earlier months will be marked “Not applicable” and won’t be charged."}</p>
        </section>
      )}

      {isEnrolledView ? (
        // Grade-wise grouped view for enrolled students
        <div className="space-y-4">
          {Object.keys(enrolledByGrade).length === 0 ? (
            <div className="card p-8 text-center text-gray-400 text-sm">No enrolled students found.</div>
          ) : (
            Object.entries(enrolledByGrade).map(([gradeName, students]) => (
              <div key={gradeName} className="card overflow-hidden">
                <div className="px-4 py-2 bg-primary/5 border-b border-gray-100">
                  <h3 className="text-sm font-semibold text-primary">{gradeName} — {students.length} student{students.length !== 1 ? "s" : ""}</h3>
                </div>
                {/* Mobile: one row per student (the table needs ~600px). */}
                <div className="md:hidden divide-y divide-gray-100">
                  {students.map((adm) => (
                    <div key={adm.id} className="px-4 py-3 flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="font-medium text-primary">
                          {adm.studentName}
                          {adm.studentNameNp && <span className="text-xs text-gray-400 ml-1">({adm.studentNameNp})</span>}
                        </div>
                        <div className="text-xs text-gray-500 mt-0.5">
                          {[adm.guardianName || adm.fatherName, adm.guardianPhone, adm.appliedDate].filter(Boolean).join(" · ") || "—"}
                        </div>
                      </div>
                      <span className="shrink-0 text-xs px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700">ENROLLED</span>
                    </div>
                  ))}
                </div>
                <div className="overflow-x-auto hidden md:block"><table className="w-full text-sm">
                  <tbody>
                    {students.map((adm) => (
                      <tr key={adm.id} className="border-t border-gray-100 hover:bg-surface transition-colors">
                        <td className="px-4 py-2">
                          <span className="font-medium text-primary">{adm.studentName}</span>
                          {adm.studentNameNp && <span className="text-xs text-gray-400 ml-1">({adm.studentNameNp})</span>}
                        </td>
                        <td className="px-4 py-2 text-gray-500">{adm.guardianName || adm.fatherName || "—"}</td>
                        <td className="px-4 py-2 text-gray-500">{adm.guardianPhone || "—"}</td>
                        <td className="px-4 py-2 text-gray-500">{adm.appliedDate}</td>
                        <td className="px-4 py-2 text-center">
                          <span className="text-xs px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700">ENROLLED</span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table></div>
              </div>
            ))
          )}
        </div>
      ) : (
        // Standard paginated table view
        <>
          <div className="card overflow-hidden">
            {/* Mobile: one card per application (the table needs ~750px). */}
            <div className="md:hidden divide-y divide-gray-100">
              {paginatedAdmissions.map((adm) => (
                <div key={adm.id} className="p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="font-medium text-primary">
                        {adm.studentName}
                        {adm.studentNameNp && <span className="text-xs text-gray-400 ml-1">({adm.studentNameNp})</span>}
                      </div>
                      <div className="text-xs text-gray-500 mt-0.5">
                        Grade {adm.applyingForGrade.name} · Applied {adm.appliedDate}
                      </div>
                      <div className="text-xs text-gray-500 mt-0.5">
                        {[adm.guardianName || adm.fatherName, adm.guardianPhone].filter(Boolean).join(" · ") || "—"}
                      </div>
                    </div>
                    <span className={`shrink-0 text-xs px-2 py-0.5 rounded-full ${statusColors[adm.status] || ""}`}>{adm.status}</span>
                  </div>
                  {adm.status !== "ENROLLED" && (
                    <div className="flex justify-end gap-1 mt-1 -mb-1">
                      {adm.status === "PENDING" && (
                        <>
                          <button onClick={() => handleApprove(adm.id)} className="p-1.5 rounded hover:bg-emerald-50 text-gray-400 hover:text-emerald-600" aria-label="Approve"><Check size={16} /></button>
                          <button onClick={() => handleReject(adm.id)} className="p-1.5 rounded hover:bg-red-50 text-gray-400 hover:text-red-600" aria-label="Reject"><X size={16} /></button>
                        </>
                      )}
                      {adm.status === "APPROVED" && (
                        <button onClick={() => handleStartEnroll(adm)} className="p-1.5 rounded hover:bg-blue-50 text-gray-400 hover:text-blue-600" aria-label="Enroll"><UserPlus size={16} /></button>
                      )}
                      <button onClick={() => handleDelete(adm.id)} className="p-1.5 rounded hover:bg-red-50 text-gray-400 hover:text-red-600" aria-label="Delete"><Trash2 size={16} /></button>
                    </div>
                  )}
                </div>
              ))}
            </div>

            <div className="overflow-x-auto hidden md:block"><table className="w-full text-sm">
              <thead>
                <tr className="table-header">
                  <th className="text-left px-4 py-2">Student Name</th>
                  <th className="text-left px-4 py-2">Grade</th>
                  <th className="text-left px-4 py-2">Guardian</th>
                  <th className="text-left px-4 py-2">Phone</th>
                  <th className="text-left px-4 py-2">Applied</th>
                  <th className="text-center px-4 py-2">Status</th>
                  <th className="text-right px-4 py-2">Actions</th>
                </tr>
              </thead>
              <tbody>
                {paginatedAdmissions.map((adm) => (
                  <tr key={adm.id} className="border-t border-gray-100 hover:bg-surface transition-colors">
                    <td className="px-4 py-2">
                      <span className="font-medium text-primary">{adm.studentName}</span>
                      {adm.studentNameNp && <span className="text-xs text-gray-400 ml-1">({adm.studentNameNp})</span>}
                    </td>
                    <td className="px-4 py-2">{adm.applyingForGrade.name}</td>
                    <td className="px-4 py-2 text-gray-500">{adm.guardianName || adm.fatherName || "—"}</td>
                    <td className="px-4 py-2 text-gray-500">{adm.guardianPhone || "—"}</td>
                    <td className="px-4 py-2 text-gray-500">{adm.appliedDate}</td>
                    <td className="px-4 py-2 text-center">
                      <span className={`text-xs px-2 py-0.5 rounded-full ${statusColors[adm.status] || ""}`}>
                        {adm.status}
                      </span>
                    </td>
                    <td className="px-4 py-2 text-right">
                      <div className="flex justify-end gap-1">
                        {adm.status === "PENDING" && (
                          <>
                            <button onClick={() => handleApprove(adm.id)} className="p-1.5 rounded hover:bg-emerald-50 text-gray-400 hover:text-emerald-600 transition-all" title="Approve">
                              <Check size={14} />
                            </button>
                            <button onClick={() => handleReject(adm.id)} className="p-1.5 rounded hover:bg-red-50 text-gray-400 hover:text-red-600 transition-all" title="Reject">
                              <X size={14} />
                            </button>
                          </>
                        )}
                        {adm.status === "APPROVED" && (
                          <button onClick={() => handleStartEnroll(adm)} className="p-1.5 rounded hover:bg-blue-50 text-gray-400 hover:text-blue-600 transition-all" title="Enroll">
                            <UserPlus size={14} />
                          </button>
                        )}
                        {adm.status !== "ENROLLED" && (
                          <button onClick={() => handleDelete(adm.id)} className="p-1.5 rounded hover:bg-red-50 text-gray-400 hover:text-red-600 transition-all" title="Delete">
                            <Trash2 size={14} />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table></div>
            {paginatedAdmissions.length === 0 && (
              <div className="p-8 text-center text-gray-400 text-sm">No admission applications found.</div>
            )}
          </div>

          {/* Pagination */}
          {totalPages > 1 && (
            <div className="flex flex-wrap items-center justify-center gap-3 mt-4">
              <button onClick={() => setCurrentPage(Math.max(1, currentPage - 1))} disabled={currentPage <= 1} className="btn-ghost text-xs">Previous</button>
              <span className="text-sm text-gray-500">Page {currentPage} of {totalPages} ({admissions.length} total)</span>
              <button onClick={() => setCurrentPage(Math.min(totalPages, currentPage + 1))} disabled={currentPage >= totalPages} className="btn-ghost text-xs">Next</button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
