import type { ReactNode } from "react";
import type { Grade } from "@/hooks/useReferenceData";
import BSDatePicker from "@/components/ui/BSDatePicker";
import { X } from "lucide-react";
import StudentPhotoPicker from "@/features/students/photos/StudentPhotoPicker";
import { GovernmentStudentIdField, StudentProfileExtraFields, studentProfileExtraValues } from "@/features/students/StudentProfileExtraFields";

export function newAdmissionForm() {
  return {
    ...studentProfileExtraValues(),
    studentName: "", studentNameNp: "", dateOfBirth: "", gender: "",
    fatherName: "", motherName: "", guardianName: "", guardianPhone: "",
    address: "", previousSchool: "", applyingForGradeId: "", appliedDate: "", remarks: "",
  };
}

type AdmissionFormValues = ReturnType<typeof newAdmissionForm>;

export function AdmissionForm({
  form, setForm, grades, photo, setPhoto, processingPhoto, setProcessingPhoto, submitting, resetForm, handleSubmit, nameMatches, editing = false,
}: {
  form: AdmissionFormValues;
  setForm: (form: AdmissionFormValues) => void;
  grades: Grade[];
  photo: string;
  setPhoto: (photo: string) => void;
  processingPhoto: boolean;
  setProcessingPhoto: (processing: boolean) => void;
  submitting: boolean;
  resetForm: () => void;
  handleSubmit: () => Promise<void>;
  nameMatches?: ReactNode;
  editing?: boolean;
}) {
  return (
    <div className="card p-5 mb-6">
      <div className="flex items-center justify-between mb-4">
        <h2 className="font-semibold text-primary">{editing ? "Edit Admission Application" : "New Admission Application"}</h2>
        <button type="button" aria-label="Cancel admission application" disabled={submitting} onClick={resetForm} className="text-gray-400 hover:text-gray-600"><X size={16} /></button>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="sm:col-span-3 sm:max-w-sm"><GovernmentStudentIdField value={form.governmentStudentId} onChange={governmentStudentId=>setForm({...form,governmentStudentId})} disabled={submitting}/></div>
        <div>
          <label className="label">Student Name (English) *</label>
          <input className="input" aria-label="Student Name (English)" maxLength={200} value={form.studentName} onChange={(e) => setForm({ ...form, studentName: e.target.value })} />
        </div>
        <div>
          <label className="label">Student Name (Nepali)</label>
          <input className="input" value={form.studentNameNp} onChange={(e) => setForm({ ...form, studentNameNp: e.target.value })} />
        </div>
        <div>
          <label className="label">Date of Birth</label>
          <BSDatePicker value={form.dateOfBirth} onChange={(date) => setForm({ ...form, dateOfBirth: date })} placeholder="2068/05/15" />
        </div>
        {nameMatches && <div className="sm:col-span-3">{nameMatches}</div>}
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
          <input type="tel" className="input" value={form.guardianPhone} onChange={(e) => setForm({ ...form, guardianPhone: e.target.value })} />
        </div>
        <StudentProfileExtraFields values={form} onChange={(key, value) => setForm({ ...form, [key]: value })} disabled={submitting} />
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
        {!editing && <div>
          <label className="label">Applied Date (BS) *</label>
          <BSDatePicker value={form.appliedDate} onChange={(date) => setForm({ ...form, appliedDate: date })} placeholder="2082/01/05" />
        </div>}
      </div>
      {!editing && <div className="mt-3">
        <StudentPhotoPicker photo={photo} onChange={setPhoto} disabled={submitting}
          processing={processingPhoto} onProcessing={setProcessingPhoto} />
      </div>}
      <div className="mt-3">
        <label className="label">Remarks</label>
        <textarea className="input" value={form.remarks} onChange={(e) => setForm({ ...form, remarks: e.target.value })} placeholder="Optional notes" />
      </div>
      <div className="mt-3 flex justify-end">
        <button onClick={handleSubmit} disabled={processingPhoto || submitting} className="btn-primary text-sm">
          {submitting ? "Saving…" : editing ? "Save Changes" : "Submit Application"}
        </button>
      </div>
    </div>
  );
}
