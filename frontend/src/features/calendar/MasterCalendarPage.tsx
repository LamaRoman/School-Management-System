"use client";
import { useState } from "react";
import useSWR from "swr";
import { api, getErrorMessage } from "@/lib/api";
import toast from "react-hot-toast";
import { Plus, Trash2, Edit2, X, ChevronLeft, ChevronRight, Download, Loader2 } from "lucide-react";
import BSDatePicker from "@/components/ui/BSDatePicker";
import { useConfirm } from "@/components/ui/ConfirmDialog";
import {
  BS_MONTH_NAMES,
  getTodayBSParts,
  getDaysInBSMonth,
  getStartWeekday,
  formatBSDate,
  formatBSDateLong,
} from "@/lib/bsDate";

interface MasterEvent {
  id: string;
  title: string;
  description?: string;
  date: string; // BS "YYYY/MM/DD"
  type: string;
  source: string; // MANUAL | CALENDARIFIC
}

const eventTypes = ["HOLIDAY", "EVENT", "MEETING", "EXAM", "OTHER"];

const typeColors: Record<string, string> = {
  EVENT: "bg-emerald-50 text-emerald-700 border-emerald-200",
  HOLIDAY: "bg-amber-50 text-amber-700 border-amber-200",
  MEETING: "bg-blue-50 text-blue-700 border-blue-200",
  EXAM: "bg-purple-50 text-purple-700 border-purple-200",
  OTHER: "bg-gray-100 text-gray-600 border-gray-200",
};
const typeDot: Record<string, string> = {
  EVENT: "bg-emerald-500",
  HOLIDAY: "bg-amber-500",
  MEETING: "bg-blue-500",
  EXAM: "bg-purple-500",
  OTHER: "bg-gray-400",
};

export default function MasterCalendarPage() {
  const confirm = useConfirm();
  const today = getTodayBSParts();

  const [importing, setImporting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [viewYear, setViewYear] = useState(today.year);
  const [viewMonth, setViewMonth] = useState(today.month);
  const { data: events = [], isLoading: loading, error: loadError, mutate: fetchEvents } =
    useSWR<MasterEvent[]>(`/master-calendar?year=${viewYear}`);

  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState({ title: "", description: "", date: "", type: "HOLIDAY" });

  const resetForm = () => {
    setForm({ title: "", description: "", date: "", type: "HOLIDAY" });
    setEditingId(null);
    setShowForm(false);
  };

  const openNewEventOnDay = (day: number) => {
    resetForm();
    setForm((f) => ({ ...f, date: formatBSDate(viewYear, viewMonth, day) }));
    setShowForm(true);
  };

  const handleEdit = (ev: MasterEvent) => {
    setForm({ title: ev.title, description: ev.description || "", date: ev.date, type: ev.type });
    setEditingId(ev.id);
    setShowForm(true);
  };

  const handleSubmit = async () => {
    if (saving) return;
    if (!form.title.trim() || !form.date) {
      toast.error("Title and date are required");
      return;
    }
    setSaving(true);
    try {
      const payload = {
        title: form.title.trim(),
        description: form.description.trim() || "",
        date: form.date,
        type: form.type,
      };
      if (editingId) {
        await api.put(`/master-calendar/${editingId}`, payload);
        toast.success("Event updated");
      } else {
        await api.post("/master-calendar", payload);
        toast.success("Event added");
      }
      resetForm();
      void fetchEvents();
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    if (!await confirm({ title: "Delete event", message: "This will remove it from every school's calendar.", confirmLabel: "Delete", variant: "danger" })) return;
    try {
      await api.delete(`/master-calendar/${id}`);
      toast.success("Event deleted");
      void fetchEvents();
    } catch (err) {
      toast.error(getErrorMessage(err));
    }
  };

  const handleImport = async () => {
    if (!await confirm({
      title: `Import Nepal holidays for ${viewYear}`,
      message: `Fetch national holidays for BS ${viewYear} and add any that aren't already in the calendar. Existing entries (including your edits) are left untouched.`,
      confirmLabel: "Import",
    })) return;
    setImporting(true);
    try {
      const res = await api.post<{ fetched: number; imported: number; skipped: number }>("/master-calendar/import", { year: viewYear });
      toast.success(`Imported ${res.imported} holiday${res.imported !== 1 ? "s" : ""} for ${viewYear}${res.skipped ? ` · ${res.skipped} already present` : ""}`);
      void fetchEvents();
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setImporting(false);
    }
  };

  const goToPrevMonth = () => {
    if (viewMonth === 1) { setViewMonth(12); setViewYear(viewYear - 1); }
    else setViewMonth(viewMonth - 1);
  };
  const goToNextMonth = () => {
    if (viewMonth === 12) { setViewMonth(1); setViewYear(viewYear + 1); }
    else setViewMonth(viewMonth + 1);
  };

  const daysInMonth = getDaysInBSMonth(viewYear, viewMonth);
  const startWeekday = getStartWeekday(viewYear, viewMonth);
  const eventsByDate = (date: string) => events.filter((e) => e.date === date);
  const monthPrefix = `${viewYear}/${String(viewMonth).padStart(2, "0")}/`;
  const sorted = [...events]
    .filter((e) => e.date.startsWith(monthPrefix))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));

  if (loading) return <div className="card p-8 text-center text-gray-400">Loading...</div>;
  if (loadError) return <div className="card p-6 text-center" role="alert">
    <p>Could not load the master calendar.</p>
    <button type="button" onClick={() => void fetchEvents()} className="btn-outline mt-3">Retry</button>
  </div>;

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
        <div>
          <h1 className="text-2xl font-display font-bold text-primary">Master Calendar</h1>
          <p className="text-sm text-gray-500 mt-1">National holidays &amp; events every school inherits (read-only for them).</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button onClick={handleImport} disabled={importing} className="btn-outline text-xs disabled:opacity-60">
            {importing ? <Loader2 size={14} className="animate-spin" /> : <Download size={14} />}
            {importing ? "Importing..." : `Import ${viewYear} Holidays`}
          </button>
          <button onClick={() => { resetForm(); setShowForm(true); }} className="btn-primary text-xs">
            <Plus size={14} /> New Event
          </button>
        </div>
      </div>

      {showForm && (
        <div className="card p-5 mb-6">
          <div className="flex items-center justify-between mb-4">
            <h2 className="font-semibold text-primary">{editingId ? "Edit Event" : "New Event"}</h2>
            <button aria-label="Close event form" disabled={saving} onClick={resetForm} className="text-gray-400 hover:text-gray-600"><X size={16} /></button>
          </div>
          <p className="mb-3 text-sm text-gray-600">This event appears on every school’s calendar.</p>
          <div className="space-y-3">
            <div>
              <label className="label">Title *</label>
              <input className="input" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="e.g. Republic Day" />
            </div>
            <div>
              <label className="label">Description</label>
              <textarea className="input min-h-[70px]" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="Optional details..." />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="label">Date (BS) *</label>
                <BSDatePicker value={form.date} onChange={(date) => setForm({ ...form, date })} placeholder="2082/01/15" />
              </div>
              <div>
                <label className="label">Type</label>
                <select className="input" value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })}>
                  {eventTypes.map((t) => (<option key={t} value={t}>{t}</option>))}
                </select>
              </div>
              <div className="flex items-end sm:justify-end">
                <button onClick={handleSubmit} disabled={saving} className="btn-primary text-sm">
                  {saving ? "Saving…" : editingId ? "Update Event" : "Add Event"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 lg:gap-6">
        {/* Month grid */}
        <div className="lg:col-span-2 card p-3 sm:p-5">
          <div className="flex items-center justify-between mb-4">
            <button onClick={goToPrevMonth} className="p-1.5 hover:bg-surface rounded-lg"><ChevronLeft size={18} className="text-gray-600" /></button>
            <h2 className="font-display font-bold text-primary text-lg">{BS_MONTH_NAMES[viewMonth - 1]} {viewYear}</h2>
            <button onClick={goToNextMonth} className="p-1.5 hover:bg-surface rounded-lg"><ChevronRight size={18} className="text-gray-600" /></button>
          </div>

          <div className="grid grid-cols-7 mb-1">
            {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d) => (
              <div key={d} className={`text-center text-xs font-medium py-1 ${d === "Sat" ? "text-red-500" : "text-gray-400"}`}>{d}</div>
            ))}
          </div>

          <div className="grid grid-cols-7 gap-1">
            {Array.from({ length: startWeekday }).map((_, i) => (<div key={`empty-${i}`} />))}
            {Array.from({ length: daysInMonth }).map((_, i) => {
              const day = i + 1;
              const dateStr = formatBSDate(viewYear, viewMonth, day);
              const dayEvents = eventsByDate(dateStr);
              const isToday = today.year === viewYear && today.month === viewMonth && today.day === day;
              const isSat = (startWeekday + i) % 7 === 6;
              const hasHoliday = dayEvents.some((e) => e.type === "HOLIDAY");
              const hasEvents = dayEvents.length > 0;
              const cellBg = hasHoliday
                ? "bg-red-50 border-red-200"
                : hasEvents
                ? "bg-blue-50 border-blue-100"
                : "border-gray-100";
              return (
                <button
                  key={day}
                  onClick={() => openNewEventOnDay(day)}
                  className={`min-h-14 sm:min-h-20 rounded-lg border p-1 sm:p-2 text-left align-top transition-all hover:border-primary ${cellBg} ${isToday ? "ring-2 ring-primary ring-inset" : ""}`}
                >
                  <div className={`text-sm sm:text-base font-semibold mb-1 sm:mb-1.5 ${isToday ? "text-primary" : hasHoliday || isSat ? "text-red-500" : "text-gray-700"}`}>{day}</div>
                  <div className="space-y-1 flex flex-wrap gap-1 sm:block">
                    {dayEvents.slice(0, 2).map((ev) => (
                      <div key={ev.id} className="flex items-center gap-1.5">
                        <span className={`w-2 h-2 rounded-full shrink-0 ${typeDot[ev.type] || typeDot.OTHER}`} />
                        <span className="hidden sm:inline text-xs text-gray-700 truncate">{ev.title}</span>
                      </div>
                    ))}
                    {dayEvents.length > 2 && (<div className="hidden sm:block text-xs text-gray-400">+{dayEvents.length - 2} more</div>)}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Sidebar — events for the viewed month */}
        <div className="card p-5">
          <h2 className="font-semibold text-primary mb-4">{BS_MONTH_NAMES[viewMonth - 1]} {viewYear} Events <span className="text-xs font-normal text-gray-400">({sorted.length})</span></h2>
          <div className="space-y-2 max-h-[600px] overflow-y-auto">
            {sorted.map((ev) => (
              <div key={ev.id} className={`border rounded-lg p-3 ${typeColors[ev.type] || typeColors.OTHER}`}>
                <div className="flex items-start justify-between gap-2">
                  <div className="flex-1 min-w-0">
                    <div className="text-xs font-medium opacity-70">{formatBSDateLong(ev.date)}</div>
                    <div className="font-semibold text-sm truncate">{ev.title}</div>
                    {ev.source === "CALENDARIFIC" && <div className="text-[10px] mt-0.5 opacity-60 uppercase tracking-wide">Imported</div>}
                  </div>
                  <div className="flex items-center gap-0.5 shrink-0">
                    <button onClick={() => handleEdit(ev)} className="p-1 rounded hover:bg-white/60"><Edit2 size={12} /></button>
                    <button onClick={() => handleDelete(ev.id)} className="p-1 rounded hover:bg-white/60"><Trash2 size={12} /></button>
                  </div>
                </div>
              </div>
            ))}
            {sorted.length === 0 && (
              <div className="text-center text-gray-400 text-sm py-8">No events in {BS_MONTH_NAMES[viewMonth - 1]} {viewYear}.</div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
