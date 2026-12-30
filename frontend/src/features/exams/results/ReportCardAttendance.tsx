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

interface AttendanceDraft extends AttendanceDates {
  original: AttendanceDates;
  expectedSavedAt?: string;
}

export function ReportCardAttendance({ sectionId, examTypeId, saved, suggested, onSaved }: {
  sectionId: string;
  examTypeId: string;
  saved: AttendancePeriod | null;
  suggested: AttendanceDates | null;
  onSaved: (snapshot: AttendancePeriod) => void;
}) {
  const [draft, setDraft] = useState<AttendanceDraft | null>(null);
  const [saving, setSaving] = useState(false);
  const defaults = {
    startDate: saved?.startDate ?? suggested?.startDate ?? "",
    endDate: saved?.endDate ?? suggested?.endDate ?? "",
  };
  const { startDate, endDate } = draft ?? defaults;
  const reversed = !!startDate && !!endDate && startDate > endDate;
  const stale = !!draft && draft.expectedSavedAt !== saved?.savedAt;

  const changeDate = (field: keyof AttendanceDates, date: string) => {
    setDraft((current) => {
      const next = {
        ...(current ?? { ...defaults, original: defaults, expectedSavedAt: saved?.savedAt }),
        [field]: date,
      };
      return next.startDate === next.original.startDate && next.endDate === next.original.endDate
        ? null
        : next;
    });
  };

  const save = async () => {
    if (!draft || !startDate || !endDate || reversed || stale || saving) return;
    setSaving(true);
    try {
      const result = await api.post<AttendancePeriod & { studentCount: number }>("/result-status/attendance", {
        sectionId, examTypeId, startDate, endDate,
        ...(draft.expectedSavedAt ? { expectedSavedAt: draft.expectedSavedAt } : {}),
      });
      onSaved(result);
      setDraft(null);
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
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <BSDatePicker label="Start date (BS)" value={startDate} onChange={(date) => changeDate("startDate", date)} disabled={saving} />
          {!startDate && <p className="mt-1 text-sm text-gray-500">The attendance register has no suggested start date for this terminal.</p>}
        </div>
        <div>
          <BSDatePicker label="End date (BS)" value={endDate} onChange={(date) => changeDate("endDate", date)} disabled={saving} />
          {!endDate && <p className="mt-1 text-sm text-gray-500">No end date was suggested. Choose an end date from the register.</p>}
        </div>
      </div>
      {reversed && <p role="alert" className="mt-2 text-sm text-red-700">Choose an end date on or after the start date.</p>}
      {stale && <p role="alert" className="mt-2 text-sm text-red-700">Saved attendance was updated elsewhere. Cancel your changes to see the latest dates.</p>}
      {draft && (
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" onClick={save} disabled={saving || !startDate || !endDate || reversed || stale} className="btn-primary text-sm">
            {saving ? "Saving…" : "Save date changes"}
          </button>
          <button type="button" onClick={() => setDraft(null)} disabled={saving} className="btn-outline text-sm">
            Cancel date changes
          </button>
        </div>
      )}
    </section>
  );
}
