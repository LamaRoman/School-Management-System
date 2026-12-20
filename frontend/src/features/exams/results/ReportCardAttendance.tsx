import { useState } from "react";
import { api, getErrorMessage } from "@/lib/api";
import BSDatePicker from "@/components/ui/BSDatePicker";
import toast from "react-hot-toast";

export interface AttendanceDates {
  startDate: string;
  endDate: string;
}

export interface AttendancePeriod extends AttendanceDates {
  savedAt: string;
}

export function ReportCardAttendance({ sectionId, examTypeId, saved, suggested, onSaved }: {
  sectionId: string;
  examTypeId: string;
  saved: AttendancePeriod | null;
  suggested: AttendanceDates | null;
  onSaved: (snapshot: AttendancePeriod) => void;
}) {
  const [editedStart, setStartDate] = useState<string | null>(null);
  const [editedEnd, setEndDate] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const startDate = editedStart ?? suggested?.startDate ?? "";
  const endDate = editedEnd ?? suggested?.endDate ?? "";

  const save = async () => {
    setSaving(true);
    try {
      const result = await api.post<AttendancePeriod & { studentCount: number }>("/result-status/attendance", {
        sectionId, examTypeId, ...(saved ? {} : { startDate, endDate }),
      });
      onSaved(result);
      toast.success(`Saved report-card attendance for ${result.studentCount} students`);
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="card p-5 mb-4">
      <h2 className="font-display font-bold text-primary mb-1">Report-card attendance</h2>
      {saved ? (
        <p className="text-sm text-gray-600 mb-3">Saved period {saved.startDate} to {saved.endDate}. Updating recalculates attendance for these dates.</p>
      ) : (
        <>
          <p className="text-sm text-gray-500 mb-3">
            {suggested ? "Check the suggested dates from the attendance register and adjust them if needed." : "Enter this terminal’s first and last attendance dates."}
          </p>
          <div className="grid gap-3 sm:grid-cols-2 mb-3">
            <BSDatePicker label="Start date (BS)" value={startDate} onChange={setStartDate} disabled={saving} />
            <BSDatePicker label="End date (BS)" value={endDate} onChange={setEndDate} disabled={saving} />
          </div>
        </>
      )}
      <button type="button" onClick={save} disabled={saving || (!saved && (!startDate || !endDate || startDate > endDate))} className="btn-primary text-sm">
        {saving ? "Saving…" : saved ? "Update saved attendance" : "Save attendance"}
      </button>
    </section>
  );
}
