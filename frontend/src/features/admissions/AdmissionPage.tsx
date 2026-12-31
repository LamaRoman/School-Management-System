"use client";
import DataState from "@/components/ui/DataState";
import { BS_MONTH_NAMES, getCurrentBSMonthName } from "@/lib/bsDate";
import { Suspense, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import useSWR, { useSWRConfig } from "swr";
import { api, getErrorMessage } from "@/lib/api";
import toast from "react-hot-toast";
import { Plus, Search, Check, X, UserPlus, Trash2, Edit2 } from "lucide-react";
import { useConfirm } from "@/components/ui/ConfirmDialog";
import { useGrades } from "@/hooks/useReferenceData";
import { useAuth } from "@/hooks/useAuth";
import { useSchoolSubscription } from "@/hooks/useSchoolSubscription";
import StudentPlacementPanel from "./StudentPlacementPanel";
import AdmissionFinder, { AdmissionNameMatches, type AdmissionMatch } from "./AdmissionFinder";
import { AdmissionForm, newAdmissionForm } from "./AdmissionForm";
import { studentProfileExtraValues, type StudentProfileExtraData } from "@/features/students/StudentProfileExtraFields";

interface Admission extends StudentProfileExtraData {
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
  const { user } = useAuth();
  const { data: entitlement } = useSchoolSubscription(user?.role === "ADMIN");
  const canPlace = user?.role === "ACCOUNTANT" || (user?.role === "ADMIN" && entitlement?.plan === "BASIC");
  const [mode, setMode] = useState<"admit" | "transfer">("admit");
  const [showFinder, setShowFinder] = useState(false);
  const { mutate } = useSWRConfig();
  const [focusedApplication, setFocusedApplication] = useState<string | null>(null);
  const { activeYear, grades, loading } = useGrades();
  const filter = useSearchParams().get("status") ?? "";
  const filterStatus = Object.hasOwn(statusColors, filter) ? filter : "";
  const pathname = usePathname();
  const router = useRouter();
  const { data: admissionsData, error: admissionsError, isLoading: loadingAdmissions, mutate: reloadAdmissions } = useSWR<Admission[]>(
    activeYear ? `/admissions?academicYearId=${activeYear.id}` : null
  );
  const allAdmissions = admissionsData ?? [];
  const admissions = allAdmissions.filter(admission => (!filterStatus || admission.status === filterStatus) && (!focusedApplication || admission.id === focusedApplication));
  const [photo, setPhoto] = useState("");
  const [processingPhoto, setProcessingPhoto] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [returningMatch, setReturningMatch] = useState<AdmissionMatch | null>(null);
  const [feeStartMonth, setFeeStartMonth] = useState(getCurrentBSMonthName);
  const [enrollingId, setEnrollingId] = useState<string | null>(null);
  const [enrollSectionId, setEnrollSectionId] = useState("");
  const [enrollGradeId, setEnrollGradeId] = useState("");

  const [form, setForm] = useState(newAdmissionForm);

  const handleFilterChange = (status: string) => {
    setFocusedApplication(null);
    router.replace(status ? `${pathname}?status=${status}` : pathname, { scroll: false });
  };

  const resetForm = () => {
    setPhoto("");
    setProcessingPhoto(false);
    setForm(newAdmissionForm());
    setShowForm(false);
    setEditingId(null);
    setReturningMatch(null);
  };

  const handleSubmit = async () => {
    if (processingPhoto || submitting || returningMatch) return;
    if (!form.studentName.trim() || !form.applyingForGradeId || !form.appliedDate || !activeYear) {
      toast.error("Student name, grade, and applied date are required");
      return;
    }
    setSubmitting(true);
    try {
      const optional = (value: string) => value.trim() || (editingId ? null : undefined);
      const fields = {
        studentName: form.studentName.trim(),
        studentNameNp: optional(form.studentNameNp),
        dateOfBirth: optional(form.dateOfBirth),
        gender: optional(form.gender),
        fatherName: optional(form.fatherName),
        motherName: optional(form.motherName),
        guardianName: optional(form.guardianName),
        guardianPhone: optional(form.guardianPhone),
        ...studentProfileExtraValues(form),
        address: optional(form.address),
        previousSchool: optional(form.previousSchool),
        applyingForGradeId: form.applyingForGradeId,
        remarks: optional(form.remarks),
      };
      if (editingId) await api.put(`/admissions/${editingId}`, fields);
      else await api.post("/admissions", { ...fields, photo: photo || undefined, academicYearId: activeYear.id, appliedDate: form.appliedDate });
      toast.success(editingId ? "Admission application updated" : "Admission application created");
      resetForm();
      reloadAdmissions();
      void mutate(key => typeof key === "string" && key.startsWith("/admissions/search-students?"));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not submit the application.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleStartEdit = (admission: Admission) => {
    resetForm(); setEditingId(admission.id); setEnrollingId(null); setShowFinder(false); setShowForm(true);
    setForm({ ...newAdmissionForm(), ...studentProfileExtraValues(admission), studentName: admission.studentName,
      studentNameNp: admission.studentNameNp ?? "", dateOfBirth: admission.dateOfBirth ?? "", gender: admission.gender ?? "",
      fatherName: admission.fatherName ?? "", motherName: admission.motherName ?? "", guardianName: admission.guardianName ?? "",
      guardianPhone: admission.guardianPhone ?? "", address: admission.address ?? "", previousSchool: admission.previousSchool ?? "",
      applyingForGradeId: admission.applyingForGrade.id, appliedDate: admission.appliedDate, remarks: admission.remarks ?? "" });
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const handleApprove = async (id: string) => {
    try {
      await api.post(`/admissions/${id}/approve`, {
        reviewedDate: new Date().toISOString().split("T")[0],
      });
      toast.success("Admission approved");
      reloadAdmissions();
      void mutate(key => typeof key === "string" && key.startsWith("/admissions/search-students?"));
    } catch (err) { toast.error(getErrorMessage(err)); }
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
      void mutate(key => typeof key === "string" && key.startsWith("/admissions/search-students?"));
    } catch (err) { toast.error(getErrorMessage(err)); }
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
      void mutate(key => typeof key === "string" && key.startsWith("/admissions/search-students?"));
    } catch (err) { toast.error(getErrorMessage(err)); }
    finally { setSubmitting(false); }
  };

  const handleDelete = async (id: string) => {
    if (!await confirm({ title: "Delete application", message: "This admission application will be permanently deleted.", confirmLabel: "Delete", variant: "danger" })) return;
    try {
      await api.delete(`/admissions/${id}`);
      toast.success("Deleted");
      reloadAdmissions();
      void mutate(key => typeof key === "string" && key.startsWith("/admissions/search-students?"));
    } catch (err) { toast.error(getErrorMessage(err)); }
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
  const [previousFilter, setPreviousFilter] = useState(filterStatus);
  if (filterStatus !== previousFilter) {
    setPreviousFilter(filterStatus);
    setCurrentPage(1);
  }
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

  if (loading || loadingAdmissions) return <div className="card"><DataState kind="loading" title="Loading admissions…"/></div>;
  if (admissionsError && !admissionsData) return (
    <div className="card"><DataState kind="error" title="Could not load admissions" retry={() => void reloadAdmissions()}/></div>
  );

  const placementMode = canPlace && mode === "transfer";
  return (
    <div className="mx-auto max-w-7xl p-4 sm:p-6">
      <div className="flex flex-wrap items-end justify-between gap-3 mb-6">
        <div>
          <h1 className="text-2xl font-display font-bold text-primary">Admissions</h1>
          <p className="text-sm text-gray-500 mt-1">Manage new and returning student admissions</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {canPlace && <button className="btn-outline" type="button" disabled={submitting || processingPhoto || showForm || (showFinder && !placementMode)} onClick={()=>{setMode(placementMode ? "admit" : "transfer");setShowFinder(false);}}>{placementMode ? "Back to admissions" : "Section transfer"}</button>}
          <button className="btn-outline" type="button" disabled={submitting || processingPhoto || showForm || (showFinder && !placementMode)} onClick={()=>{setMode("admit");setShowFinder(true);}}><Search size={16}/> Find student</button>
          <button className="btn-primary" type="button" disabled={submitting || processingPhoto || showForm || (showFinder && !placementMode) || !activeYear} onClick={()=>{setMode("admit");setShowFinder(false);resetForm();setShowForm(true);setFocusedApplication(null);}}><Plus size={16}/> New Application</button>
        </div>
      </div>
      {placementMode ? <StudentPlacementPanel mode="transfer" grades={grades} activeYear={activeYear}/> : <>
      {showFinder && <AdmissionFinder grades={grades} activeYear={activeYear} canPlace={canPlace} disabled={submitting || processingPhoto || showForm} onClose={()=>setShowFinder(false)} onNew={name=>{setShowFinder(false);setForm({...newAdmissionForm(),studentName:name});setShowForm(true);setFocusedApplication(null);}} onApplication={(id,status)=>{setShowForm(false);handleFilterChange(status);setFocusedApplication(id);setCurrentPage(1);}} onEnrollment={async()=>{await reloadAdmissions();}}/>}

      {/* Application Form */}
      {showForm && returningMatch && (
        <div className="mb-6"><StudentPlacementPanel key={returningMatch.id} mode="returning" grades={grades} activeYear={activeYear} initialStudent={returningMatch}
          onClose={()=>setReturningMatch(null)} onFinished={async()=>{resetForm();await reloadAdmissions();void mutate(key=>typeof key==="string" && key.startsWith("/admissions/search-students?"));}}/></div>
      )}
      {showForm && !returningMatch && (
        <AdmissionForm
          form={form}
          setForm={setForm}
          grades={grades}
          photo={photo}
          setPhoto={setPhoto}
          processingPhoto={processingPhoto}
          setProcessingPhoto={setProcessingPhoto}
          submitting={submitting}
          resetForm={resetForm}
          handleSubmit={handleSubmit}
          editing={!!editingId}
          nameMatches={!editingId && form.studentName.trim().length >= 2 && <AdmissionNameMatches name={form.studentName} activeYear={activeYear} canPlace={canPlace} busy={submitting || processingPhoto}
            onSelect={setReturningMatch} onApplication={(id,status)=>{resetForm();handleFilterChange(status);setFocusedApplication(id);setCurrentPage(1);}}/>}
        />
      )}

      {/* Status filter */}
      {focusedApplication && <div className="mb-3 flex justify-between items-center"><span className="text-sm font-medium text-slate-700">Showing the selected application</span><button className="btn-outline" onClick={()=>{setFocusedApplication(null);setCurrentPage(1);}}>Show all applications</button></div>}
      <div className="card flex items-center gap-2 mb-4 p-3 flex-wrap">
        {[
          { key: "", label: `All (${counts.all})` },
          { key: "PENDING", label: `Pending (${counts.pending})` },
          { key: "APPROVED", label: `Approved (${counts.approved})` },
          { key: "ENROLLED", label: `Enrolled (${counts.enrolled})` },
          { key: "REJECTED", label: `Rejected (${counts.rejected})` },
        ].map((f) => (
          <button key={f.key} aria-pressed={filterStatus === f.key} onClick={() => handleFilterChange(f.key)}
            className={`px-3 py-2 rounded-lg text-sm font-semibold transition-colors ${filterStatus === f.key ? "bg-[#e4f2ee] text-teal-800 border border-teal-200" : "bg-white border border-slate-200 text-slate-700 hover:bg-[#e4f2ee]"}`}>
            {f.label}
          </button>
        ))}
        {filterStatus === "PENDING" && !focusedApplication && counts.pending > 0 && (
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
            <div className="card"><DataState kind="empty" title="No enrolled students found"/></div>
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
                      <button disabled={showForm || submitting} onClick={() => handleStartEdit(adm)} className="p-1.5 rounded hover:bg-surface text-gray-400 hover:text-primary" aria-label="Edit admission"><Edit2 size={16}/></button>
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
                        {adm.status !== "ENROLLED" && <button disabled={showForm || submitting} onClick={() => handleStartEdit(adm)} className="p-1.5 rounded hover:bg-surface text-gray-400 hover:text-primary" title="Edit admission" aria-label="Edit admission"><Edit2 size={14}/></button>}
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
              <DataState kind="empty" title="No admission applications found" detail="Choose another status or create a new application."/>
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
      </>}
    </div>
  );
}
