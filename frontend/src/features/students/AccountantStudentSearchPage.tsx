"use client";
import { useState, useEffect } from "react";
import Link from "next/link";
import useSWR from "swr";
import { Search, User, UserMinus, RotateCcw, Trash2, AlertTriangle, Users } from "lucide-react";
import { api, getErrorMessage } from "@/lib/api";
import { useConfirm } from "@/components/ui/ConfirmDialog";
import toast from "react-hot-toast";
import { StudentDetailsPrint } from "./StudentDetailsPrint";
import { GovernmentStudentIdField, StudentProfileExtraFields, StudentProfileExtraDetails, studentProfileExtraValues, type StudentProfileExtraData } from "./StudentProfileExtraFields";
import { useAuth } from "@/hooks/useAuth";
import { useGrades } from "@/hooks/useReferenceData";
import { useSchoolSubscription } from "@/hooks/useSchoolSubscription";
import { canRead } from "@/features/subscriptions/subscriptionTypes";
import { StudentCount } from "./StudentCount";

interface Student extends StudentProfileExtraData {
  id: string; name: string; nameNp?: string; rollNo?: number;
  dateOfBirth?: string; gender?: string; guardianName?: string; guardianPhone?: string; fatherName?: string; motherName?: string;
  address?: string; status: string; isActive: boolean;
  section: { name: string; grade: { name: string } };
}

type DeleteImpact = { studentId:string; name:string; className:string; sectionName:string; rollNo:number|null; marks:number; attendanceDays:number; feePayments:number; feeAmount:number; feeNotices:number; stockCharges:number; parentPaymentProofs:number; creditEntries:number; financialHistory:boolean; legacyAdmissions:number; legacyAdmissionCandidates:{id:string;studentName:string;dateOfBirth?:string|null;guardianName?:string|null;guardianPhone?:string|null;appliedDate:string;applyingForGrade:{name:string};academicYear:{yearBS:string}}[]; blockers:string[] };

export default function AccountantStudentSearchPage() {
  const { user } = useAuth();
  const confirm = useConfirm();
  const [showDeactivated, setShowDeactivated] = useState(false);
  const [deleteImpact,setDeleteImpact] = useState<DeleteImpact|null>(null);
  const [typed,setTyped]=useState("");
  const [legacyAdmissionIds,setLegacyAdmissionIds]=useState<string[]>([]);
  const [reason,setReason]=useState("");
  const [busy,setBusy]=useState(false);
  const [profileEdit,setProfileEdit]=useState(false);
  const [profileForm,setProfileForm]=useState({...studentProfileExtraValues(),name:"",nameNp:"",fatherName:"",motherName:"",guardianName:"",guardianPhone:""});
  const { grades, loading, activeYear } = useGrades();
  const { data: subscription } = useSchoolSubscription();
  const [showCount, setShowCount] = useState(false);
  const canViewCount = canRead(subscription, "ADVANCED_FEES");
  const [selectedGrade, setSelectedGrade] = useState("");
  const [selectedSection, setSelectedSection] = useState("");
  const { data: sectionStudents, mutate: reloadSection } = useSWR<Student[]>(
    selectedSection ? `/students?sectionId=${selectedSection}${showDeactivated ? "&status=deactivated" : ""}` : null
  );
  const students = sectionStudents ?? [];
  const [selectedStudent, setSelectedStudent] = useState<Student | null>(null);

  // Global search
  const [globalQuery, setGlobalQuery] = useState("");
  const [searchTerm, setSearchTerm] = useState("");
  const query = globalQuery.trim();
  useEffect(() => {
    const timer = setTimeout(() => setSearchTerm(query), 350);
    return () => clearTimeout(timer);
  }, [query]);
  const ready = query.length >= 2 && query === searchTerm;
  const search = useSWR<Student[]>(ready ? `/students?search=${encodeURIComponent(searchTerm)}${showDeactivated ? "&status=deactivated" : ""}` : null);
  const globalResults = ready ? search.data ?? [] : [];
  const globalSearching = query.length >= 2 && (!ready || search.isLoading);

  const reload = async () => { setSelectedStudent(null); setDeleteImpact(null); setProfileEdit(false); await Promise.all([reloadSection(),search.mutate()]); };
  async function changeStatus(student:Student) {
    if(busy || user?.role!=="ACCOUNTANT") return;
    if(!await confirm({title:student.isActive?"Deactivate student":"Reactivate student",message:student.isActive?`${student.name} will be hidden from active student lists. Records and financial history are kept.`:`Restore ${student.name} to the active student lists?`,confirmLabel:student.isActive?"Deactivate":"Reactivate",variant:student.isActive?"warning":"info"}))return;
    setBusy(true);try{if(student.isActive)await api.delete(`/students/${student.id}`);else await api.post(`/students/${student.id}/reactivate`,{});toast.success(student.isActive?"Student deactivated":"Student reactivated");await reload();}catch(e){toast.error(getErrorMessage(e));}finally{setBusy(false);}
  }
  async function reviewDelete(student:Student) {
    if(busy||user?.role!=="ACCOUNTANT") return;
    setBusy(true); try{const result=await api.get<DeleteImpact>(`/students/${student.id}/delete-impact`);setTyped("");setReason("");setLegacyAdmissionIds([]);setDeleteImpact(result);}catch(e){toast.error(getErrorMessage(e));}finally{setBusy(false);}
  }
  async function permanentDelete() {
    if(busy||!selectedStudent||!deleteImpact||selectedStudent.id!==deleteImpact.studentId||deleteImpact.blockers.length||typed.trim()!==`DELETE ${deleteImpact.name}`||!reason.trim())return;
    setBusy(true);try{await api.delete(`/students/${deleteImpact.studentId}/permanent`,{confirm:typed,reason,legacyAdmissionIds});toast.success(`${deleteImpact.name} permanently deleted`);await reload();}catch(e){toast.error(getErrorMessage(e));}finally{setBusy(false);}
  }

  function openProfileEdit(student:Student) {setProfileForm({...studentProfileExtraValues(student),name:student.name,nameNp:student.nameNp??"",fatherName:student.fatherName??"",motherName:student.motherName??"",guardianName:student.guardianName??"",guardianPhone:student.guardianPhone??""});setProfileEdit(true);}
  async function saveProfile(e:React.FormEvent) {e.preventDefault();if(busy||!selectedStudent||user?.role!=="ACCOUNTANT")return;setBusy(true);try{const saved=await api.put<Student>(`/students/${selectedStudent.id}`,profileForm);setSelectedStudent(current=>current?{...current,...profileForm,...saved}:null);setProfileEdit(false);await Promise.all([reloadSection(),search.mutate()]);toast.success("Student profile updated");}catch(e){toast.error(getErrorMessage(e));}finally{setBusy(false);}}
  const sections = grades.find((g) => g.id === selectedGrade)?.sections ?? [];

  const handleGradeChange = (gradeId: string) => {
    setSelectedGrade(gradeId);
    setSelectedSection("");
    setSelectedStudent(null);
  };

  const handleSectionChange = (sectionId: string) => {
    setSelectedSection(sectionId);
    setSelectedStudent(null);
  };

  if (loading) {
    return <div className="max-w-4xl mx-auto p-4 sm:p-6"><div className="card p-8 text-center text-gray-400">Loading...</div></div>;
  }

  if (showCount && activeYear && canViewCount) return <div className="max-w-4xl mx-auto p-4 sm:p-6"><StudentCount activeYear={activeYear} onBack={() => setShowCount(false)}/></div>;

  return (
    <div className="max-w-4xl mx-auto p-4 sm:p-6">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3"><h1 className="text-2xl font-display font-bold text-primary">Students</h1><div className="flex flex-wrap items-center gap-2">{activeYear && canViewCount && <button type="button" className="btn-outline text-sm" onClick={() => setShowCount(true)}><Users size={16}/> Student count</button>}
        {user?.role==="ACCOUNTANT"&&<div className="flex rounded-lg border border-gray-200 bg-white p-1 gap-1"><button onClick={()=>{setShowDeactivated(false);setSelectedStudent(null);setDeleteImpact(null)}} className={`px-3 py-2 rounded-md text-sm ${!showDeactivated?"bg-teal-50 text-teal-800 font-semibold":"text-gray-600"}`}>Active</button><button onClick={()=>{setShowDeactivated(true);setSelectedStudent(null);setDeleteImpact(null)}} className={`px-3 py-2 rounded-md text-sm ${showDeactivated?"bg-teal-50 text-teal-800 font-semibold":"text-gray-600"}`}>Deactivated</button></div>}</div>
      </div>

      {/* Global Search */}
      <div className="card p-5 mb-6">
        <div className="relative">
          <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
          <input
            className="input pl-9 text-base"
            placeholder="Type student name to search across all grades..."
            value={globalQuery}
            onChange={(e) => setGlobalQuery(e.target.value)}
            autoFocus
          />
          {globalSearching && <div className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-gray-400 animate-pulse">Searching...</div>}
        </div>
        {globalResults.length > 0 && (
          <div className="mt-3 border border-gray-200 rounded-lg overflow-hidden max-h-80 overflow-y-auto">
            {globalResults.map((s) => (
              <div
                key={s.id}
                onClick={() => { setSelectedStudent(s); setDeleteImpact(null); setProfileEdit(false); setGlobalQuery(""); }}
                className={`flex items-center justify-between px-4 py-3 border-b border-gray-50 cursor-pointer hover:bg-surface transition-colors ${selectedStudent?.id === s.id ? "bg-primary/5" : ""}`}
              >
                <div>
                  <p className="font-medium text-primary">{s.name}</p>
                  {s.nameNp && <p className="text-xs text-gray-400">{s.nameNp}</p>}
                </div>
                <div className="text-right">
                  <span className="text-xs font-semibold px-2 py-0.5 bg-primary/10 text-primary rounded">
                    {s.section.grade.name} - {s.section.name}
                  </span>
                  {s.rollNo != null && <p className="text-[10px] text-gray-400 mt-1">Roll #{s.rollNo}</p>}
                </div>
              </div>
            ))}
          </div>
        )}
        {ready && search.error && <p role="alert" className="mt-3 text-sm text-red-700">Could not search students. <button type="button" className="underline" onClick={() => void search.mutate()}>Retry</button></p>}
        {ready && search.data && !search.error && globalResults.length === 0 && (
          <p className="mt-3 text-sm text-gray-400 text-center">No students found</p>
        )}
      </div>

      {/* Student Detail */}
      {selectedStudent && (
        <div className="card p-5 mb-4 border-2 border-primary/20">
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center gap-3">
              <div className="w-12 h-12 bg-primary/10 rounded-full flex items-center justify-center">
                <User size={24} className="text-primary" />
              </div>
              <div>
                <p className="text-xs font-medium text-teal-800">Student ID: {selectedStudent.governmentStudentId||"Not issued / not recorded"}</p>
                <h2 className="font-display font-bold text-primary text-lg">{selectedStudent.name}</h2>
                {selectedStudent.nameNp && <p className="text-sm text-gray-500">{selectedStudent.nameNp}</p>}
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2">
              {selectedStudent.isActive && selectedStudent.status === "ACTIVE" && (
                <Link href={`/accountant/fees?student=${encodeURIComponent(selectedStudent.id)}`} className="btn-primary text-xs">{user?.role === "ACCOUNTANT" ? "Collect Fee" : "View Fee Ledger"}</Link>
              )}
              {user?.role==="ACCOUNTANT"&&<>
                <StudentDetailsPrint key={selectedStudent.id} studentId={selectedStudent.id} />
                <button disabled={busy} onClick={()=>openProfileEdit(selectedStudent)} className="btn-ghost text-xs">Edit profile</button>
                <button disabled={busy} onClick={()=>void changeStatus(selectedStudent)} className="btn-ghost text-xs flex items-center gap-1">{selectedStudent.isActive?<UserMinus size={15}/>:<RotateCcw size={15}/>} {selectedStudent.isActive?"Deactivate":"Reactivate"}</button>
                <button disabled={busy} onClick={()=>void reviewDelete(selectedStudent)} className="px-3 py-2 rounded-lg text-xs font-semibold text-red-700 hover:bg-red-50 flex items-center gap-1"><Trash2 size={15}/> Delete permanently</button>
              </>}
              <button onClick={() => {setSelectedStudent(null);setDeleteImpact(null)}} className="btn-ghost text-xs">Close</button>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3 text-sm">
            <div><span className="text-gray-500">Class:</span> <b>{selectedStudent.section.grade.name} — Section {selectedStudent.section.name}</b></div>
            <div><span className="text-gray-500">Roll No:</span> <b>{selectedStudent.rollNo || "—"}</b></div>
            <div><span className="text-gray-500">DOB:</span> <b>{selectedStudent.dateOfBirth || "—"}</b></div>
            <div><span className="text-gray-500">Gender:</span> <b>{selectedStudent.gender || "—"}</b></div>
            <div><span className="text-gray-500">Guardian:</span> <b>{selectedStudent.guardianName || "—"}</b></div>
            <div><span className="text-gray-500">Guardian phone:</span> <b>{selectedStudent.guardianPhone || "—"}</b></div>
            <div className="col-span-2"><span className="text-gray-500">Address:</span> <b>{selectedStudent.address || "—"}</b></div>
            <div><span className="text-gray-500">Status:</span> <span className={`text-xs px-2 py-0.5 rounded-full font-semibold ${selectedStudent.status === "ACTIVE" ? "bg-emerald-50 text-emerald-700" : "bg-gray-100 text-gray-600"}`}>{selectedStudent.isActive?selectedStudent.status:"DEACTIVATED"}</span></div>
          </div>
          <div className="mt-5 pt-4 border-t border-gray-100"><h3 className="font-semibold text-primary text-sm mb-3">Family, health and additional information</h3>
          {profileEdit&&user?.role==="ACCOUNTANT"?<form onSubmit={saveProfile} className="space-y-4"><div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="sm:col-span-2 max-w-sm"><GovernmentStudentIdField value={profileForm.governmentStudentId} onChange={governmentStudentId=>setProfileForm(f=>({...f,governmentStudentId}))} disabled={busy}/></div>
            <label className="label">Student name (English) *<input className="input mt-1" required maxLength={200} value={profileForm.name} onChange={e=>setProfileForm(f=>({...f,name:e.target.value}))}/></label>
            <label className="label">Student name (Nepali)<input className="input mt-1" value={profileForm.nameNp} onChange={e=>setProfileForm(f=>({...f,nameNp:e.target.value}))}/></label>
            {([['fatherName',"Father's name"],['motherName',"Mother's name"],['guardianName',"Guardian name"],['guardianPhone',"Guardian phone"]] as const).map(([key,label])=><label className="label" key={key}>{label}<input className="input mt-1" value={profileForm[key]} onChange={e=>setProfileForm(f=>({...f,[key]:e.target.value}))}/></label>)}
            <StudentProfileExtraFields values={profileForm} onChange={(key,value)=>setProfileForm(f=>({...f,[key]:value}))} disabled={busy}/>
          </div><div className="flex justify-end gap-2"><button type="button" className="btn-ghost" onClick={()=>setProfileEdit(false)}>Cancel</button><button type="submit" disabled={busy} className="btn-primary">Save profile</button></div></form>:<div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 text-sm"><div><span className="text-xs text-gray-400">Father's name</span><div>{selectedStudent.fatherName||"—"}</div></div><div><span className="text-xs text-gray-400">Mother's name</span><div>{selectedStudent.motherName||"—"}</div></div><StudentProfileExtraDetails values={selectedStudent}/></div>}
          </div>
        </div>
      )}

      {deleteImpact&&selectedStudent&&<div role="dialog" aria-modal="true" aria-labelledby="delete-student-title" className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onKeyDown={e=>{if(e.key==="Escape"&&!busy)setDeleteImpact(null)}}>
        <div className="bg-white rounded-xl shadow-xl max-w-lg w-full max-h-[90vh] overflow-y-auto p-5 sm:p-6">
          <div className="flex items-start gap-3"><span className="p-2 bg-red-50 text-red-700 rounded-lg"><AlertTriangle size={22}/></span><div><h2 id="delete-student-title" className="font-bold text-lg text-red-800">Permanently delete {deleteImpact.name}?</h2><p className="text-sm text-gray-500 mt-1">Class {deleteImpact.className} · Section {deleteImpact.sectionName} · Roll {deleteImpact.rollNo??"—"}. This action cannot be undone.</p></div></div>
          <div className="mt-4 space-y-3 text-sm">
            <div className="rounded-lg border border-red-100 bg-red-50/70 p-3"><p className="font-semibold text-red-800 mb-1">Will be removed</p><p className="text-gray-700">Student profile, contacts, photo, parent access, academic records, {deleteImpact.marks} marks and {deleteImpact.attendanceDays} attendance days. The student cannot be reactivated. Private photo cleanup is retried automatically if storage is temporarily unavailable.</p></div>
            <div className="rounded-lg border border-teal-100 bg-teal-50/70 p-3"><p className="font-semibold text-teal-800 mb-1">Will remain in accounting</p><p className="text-gray-700">Original receipts ({deleteImpact.feePayments} payment lines, Rs {deleteImpact.feeAmount.toLocaleString("en-NP",{minimumFractionDigits:2})}), fee notices ({deleteImpact.feeNotices}), stock entries ({deleteImpact.stockCharges}), refund history and payment evidence. No cash, stock balances or accounting vouchers will change.</p></div>
            {deleteImpact.legacyAdmissions>0&&<div className="rounded-lg border border-amber-200 p-3 text-amber-800"><p className="font-semibold">Review older admission records</p><p className="text-xs mt-1">Select only records you have verified belong to this student. Unselected records are kept; a matching name alone is not proof.</p><div className="mt-2 max-h-40 overflow-auto space-y-2">{deleteImpact.legacyAdmissionCandidates.map(a=><label key={a.id} className="flex gap-2 items-start p-2 border border-amber-100 rounded bg-white"><input type="checkbox" checked={legacyAdmissionIds.includes(a.id)} onChange={e=>setLegacyAdmissionIds(ids=>e.target.checked?[...ids,a.id]:ids.filter(id=>id!==a.id))}/><span className="text-xs"><b>{a.studentName} · {a.applyingForGrade.name} · {a.academicYear.yearBS} B.S.</b><br/>Applied {a.appliedDate}; DOB {a.dateOfBirth||"—"}; Guardian {a.guardianName||"—"} {a.guardianPhone||""}</span></label>)}</div></div>}
            {deleteImpact.blockers.length>0?<div role="alert" className="rounded-lg border border-amber-200 bg-amber-50 p-3"><p className="font-semibold text-amber-900">Resolve before deletion</p><ul className="list-disc pl-5 text-amber-800 mt-2 space-y-1">{deleteImpact.blockers.map(b=><li key={b}>{b}</li>)}</ul></div>:<>
              <label className="block font-medium text-gray-700">Reason for deletion<textarea className="input mt-1 w-full" value={reason} onChange={e=>setReason(e.target.value)} maxLength={500} rows={2} placeholder="Enter reason"/></label>
              <label className="block font-medium text-gray-700">Type <span className="text-red-700 font-semibold break-words">DELETE {deleteImpact.name}</span> to confirm<input autoFocus autoComplete="off" spellCheck={false} className="input mt-1 w-full" value={typed} onChange={e=>setTyped(e.target.value)}/></label>
            </>}
          </div>
          <div className="flex gap-2 justify-end mt-5"><button disabled={busy} className="btn-ghost" onClick={()=>setDeleteImpact(null)}>Cancel</button><button disabled={busy||deleteImpact.blockers.length>0||typed.trim()!==`DELETE ${deleteImpact.name}`||!reason.trim()} className="rounded-lg bg-red-700 hover:bg-red-800 disabled:opacity-40 disabled:cursor-not-allowed text-white font-semibold px-4 py-2 text-sm" onClick={()=>void permanentDelete()}>{busy?"Deleting…":"Delete permanently"}</button></div>
        </div>
      </div>}

      {/* Browse by Grade/Section */}
      <div className="border-t border-gray-200 pt-6 mt-2">
        <h2 className="text-sm font-semibold text-gray-500 uppercase tracking-wide mb-3">Or browse by grade</h2>
        <div className="flex gap-4 mb-4">
          <div className="flex-1">
            <select className="input" value={selectedGrade} onChange={(e) => handleGradeChange(e.target.value)}>
              <option value="">Select Grade</option>
              {grades.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
            </select>
          </div>
          <div className="flex-1">
            <select className="input" value={selectedSection} onChange={(e) => handleSectionChange(e.target.value)}>
              <option value="">Select Section</option>
              {sections.map((s) => <option key={s.id} value={s.id}>Section {s.name}</option>)}
            </select>
          </div>
        </div>
      </div>

      {/* Student List from Section */}
      {students.length > 0 && (
        <div className="card overflow-hidden">
          <table className="w-full text-sm">
            <thead>
              <tr className="table-header">
                <th className="text-left px-4 py-2">Roll</th>
                <th className="text-left px-4 py-2">Name</th>
                <th className="text-left px-4 py-2">Guardian</th>
                <th className="text-left px-4 py-2">Phone</th>
                <th className="text-left px-4 py-2">Status</th>
              </tr>
            </thead>
            <tbody>
              {students.map((s) => (
                <tr
                  key={s.id}
                  onClick={() => {setSelectedStudent(s);setDeleteImpact(null);setProfileEdit(false);}}
                  className={`border-t border-gray-100 cursor-pointer transition-colors ${selectedStudent?.id === s.id ? "bg-primary/5" : "hover:bg-surface"}`}
                >
                  <td className="px-4 py-2 text-gray-400">{s.rollNo || "—"}</td>
                  <td className="px-4 py-2 font-medium text-primary">{s.name}</td>
                  <td className="px-4 py-2 text-gray-600">{s.guardianName || "—"}</td>
                  <td className="px-4 py-2 text-gray-600">{s.guardianPhone || "—"}</td>
                  <td className="px-4 py-2">
                    <span className={`text-xs px-2 py-0.5 rounded-full ${s.status === "ACTIVE" ? "bg-emerald-50 text-emerald-700" : "bg-gray-100 text-gray-600"}`}>
                      {s.isActive?s.status:"DEACTIVATED"}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {selectedSection && students.length === 0 && (
        <div className="card p-8 text-center text-gray-400">No students in this section.</div>
      )}
    </div>
  );
}