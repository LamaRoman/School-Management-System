"use client";
import { useState, useEffect } from "react";
import { api, getErrorMessage } from "@/lib/api";
import toast from "react-hot-toast";
import { Plus, Trash2, Edit2, X, ChevronLeft, ChevronRight, Lock } from "lucide-react";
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

interface CalendarEvent {
  id: string;
  title: string;
  description?: string;
  date: string; // BS "YYYY/MM/DD" (first day)
  endDate?: string | null; // last day (inclusive) of a multi-day entry such as a vacation
  type: string;
  isMaster?: boolean; // national/holiday from the super-admin master calendar — read-only here
  source?: string;
  createdBy?: { email: string };
}

const eventTypes = ["EVENT", "HOLIDAY", "MEETING", "EXAM", "OTHER"];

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

export default function CalendarPage() {
  const confirm = useConfirm();
  const today = getTodayBSParts();

  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [viewYear, setViewYear] = useState(today.year);
  const [viewMonth, setViewMonth] = useState(today.month);
  // Weekdays the school is closed every week (0=Sunday .. 6=Saturday). Attendance reads this too.
  const [weeklyOff, setWeeklyOff] = useState<number[]>([6]);
  const [savingWeek, setSavingWeek] = useState(false);

  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState({ title: "", description: "", date: "", endDate: "", type: "EVENT" });

  const fetchEvents = async (year: number) => {
    try {
      const data = await api.get<CalendarEvent[]>(`/calendar-events?year=${year}`);
      setEvents(data);
    } catch (err) {
      toast.error(getErrorMessage(err));
    }
  };

  useEffect(() => {
    api.get<{ weeklyOffDays?: number[] }>("/school")
      .then((school) => { if (school?.weeklyOffDays?.length) setWeeklyOff(school.weeklyOffDays); })
      .catch(() => { /* the calendar still works; the week card just shows the default */ });
  }, []);

  const saveWeek = async (days: number[]) => {
    const previous = weeklyOff;
    setWeeklyOff(days);
    setSavingWeek(true);
    try {
      await api.put("/school/week", { weeklyOffDays: days });
      toast.success(days.length === 2 ? "Saturday and Sunday are now weekly days off" : "Saturday is now the weekly day off");
    } catch (err) {
      setWeeklyOff(previous);
      toast.error(getErrorMessage(err));
    } finally {
      setSavingWeek(false);
    }
  };

  useEffect(() => {
    (async () => {
      setLoading(true);
      await fetchEvents(viewYear);
      setLoading(false);
    })();
  }, [viewYear]);

  const resetForm = () => {
    setForm({ title: "", description: "", date: "", endDate: "", type: "EVENT" });
    setEditingId(null);
    setShowForm(false);
  };

  const openNewEventOnDay = (day: number) => {
    resetForm();
    setForm((f) => ({ ...f, date: formatBSDate(viewYear, viewMonth, day) }));
    setShowForm(true);
  };

  const handleEdit = (ev: CalendarEvent) => {
    setForm({ title: ev.title, description: ev.description || "", date: ev.date, endDate: ev.endDate || "", type: ev.type });
    setEditingId(ev.id);
    setShowForm(true);
  };

  const handleSubmit = async () => {
    if (!form.title.trim() || !form.date) {
      toast.error("Title and date are required");
      return;
    }
    if (form.endDate && form.endDate < form.date) {
      toast.error("The last day can't be before the first day");
      return;
    }
    try {
      const payload = {
        title: form.title.trim(),
        description: form.description.trim() || undefined,
        date: form.date,
        // null (not omitted) so editing a break back to a single day clears the end date
        endDate: form.endDate || null,
        type: form.type,
      };
      if (editingId) {
        await api.put(`/calendar-events/${editingId}`, payload);
        toast.success("Activity updated");
      } else {
        await api.post("/calendar-events", payload);
        toast.success("Activity added");
      }
      resetForm();
      await fetchEvents(viewYear);
    } catch (err) {
      toast.error(getErrorMessage(err));
    }
  };

  const handleDelete = async (id: string) => {
    if (!await confirm({ title: "Delete activity", message: "This calendar activity will be permanently removed.", confirmLabel: "Delete", variant: "danger" })) return;
    try {
      await api.delete(`/calendar-events/${id}`);
      toast.success("Activity deleted");
      await fetchEvents(viewYear);
    } catch (err) {
      toast.error(getErrorMessage(err));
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

  // BS dates are zero-padded "YYYY/MM/DD", so plain string comparison orders them correctly.
  const covers = (e: CalendarEvent, date: string) => e.date <= date && (e.endDate ?? e.date) >= date;
  const eventsByDate = (date: string) => events.filter((e) => covers(e, date));

  // An entry belongs to every month it touches, so a vacation that runs past month end still
  // shows up in the month it continues into.
  const monthPrefix = `${viewYear}/${String(viewMonth).padStart(2, "0")}/`;
  const monthEvents = [...events]
    .filter((e) => e.date <= `${monthPrefix}32` && (e.endDate ?? e.date) >= `${monthPrefix}01`)
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));

  if (loading) return <div className="card p-8 text-center text-gray-400">Loading...</div>;

  return (
    <div>
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-2xl font-display font-bold text-primary">Calendar</h1>
          <p className="text-sm text-gray-500 mt-1">Plan your school activities. National holidays (locked) are set centrally and shown for reference.</p>
        </div>
        <button onClick={() => { resetForm(); setShowForm(true); }} className="btn-primary text-xs">
          <Plus size={14} /> New Activity
        </button>
      </div>

      {/* School week: which weekdays are closed every week */}
      <div className="card p-4 mb-6">
        <h2 className="font-semibold text-primary text-sm mb-1">School week</h2>
        <p className="text-xs text-gray-500 mb-3">
          Days the school is closed every week. Attendance shows these days greyed out (teachers can still mark attendance if school is held).
          For a vacation or festival, add one Holiday activity and choose its first and last day; every day in between is greyed out on attendance too.
        </p>
        <div className="flex flex-wrap gap-4 text-sm" role="radiogroup" aria-label="Weekly days off">
          {[
            { label: "Saturday only", days: [6] },
            { label: "Saturday and Sunday", days: [0, 6] },
          ].map((opt) => {
            const checked = weeklyOff.length === opt.days.length && opt.days.every((d) => weeklyOff.includes(d));
            return (
              <label key={opt.label} className={`flex items-center gap-2 cursor-pointer ${savingWeek ? "opacity-60" : ""}`}>
                <input
                  type="radio"
                  name="weekly-off"
                  checked={checked}
                  disabled={savingWeek}
                  onChange={() => saveWeek(opt.days)}
                />
                {opt.label}
              </label>
            );
          })}
        </div>
      </div>

      {/* Create/Edit Form */}
      {showForm && (
        <div className="card p-5 mb-6">
          <div className="flex items-center justify-between mb-4">
            <h2 className="font-semibold text-primary">{editingId ? "Edit Activity" : "New Activity"}</h2>
            <button onClick={resetForm} className="text-gray-400 hover:text-gray-600"><X size={16} /></button>
          </div>

          <div className="space-y-3">
            <div>
              <label className="label">Title *</label>
              <input className="input" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="e.g. First Terminal Exam Begins" />
            </div>
            <div>
              <label className="label">Description</label>
              <textarea className="input min-h-[70px]" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="Optional details..." />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
              <div>
                <label className="label">{form.endDate ? "First day (BS) *" : "Date (BS) *"}</label>
                <BSDatePicker value={form.date} onChange={(date) => setForm({ ...form, date })} placeholder="2082/01/15" />
              </div>
              <div>
                <label className="label flex items-center justify-between">
                  <span>Last day <span className="font-normal text-gray-400">(optional)</span></span>
                  {form.endDate && (
                    <button type="button" onClick={() => setForm({ ...form, endDate: "" })} className="text-xs font-normal text-primary hover:underline">Clear</button>
                  )}
                </label>
                <BSDatePicker value={form.endDate} onChange={(endDate) => setForm({ ...form, endDate })} placeholder="Just one day" />
              </div>
              <div>
                <label className="label">Type</label>
                <select className="input" value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })}>
                  {eventTypes.map((t) => (<option key={t} value={t}>{t}</option>))}
                </select>
              </div>
              <div className="flex items-end sm:justify-end">
                <button onClick={handleSubmit} className="btn-primary text-sm">
                  {editingId ? "Update Activity" : "Add Activity"}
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
              const dayOfWeek = (startWeekday + i) % 7;
              const isOff = weeklyOff.includes(dayOfWeek);
              const hasHoliday = dayEvents.some((e) => e.type === "HOLIDAY");
              const hasEvents = dayEvents.length > 0;
              const cellBg = hasHoliday
                ? "bg-red-50 border-red-200"
                : hasEvents
                ? "bg-blue-50 border-blue-100"
                : isOff
                ? "bg-gray-50 border-gray-200"
                : "border-gray-100";

              return (
                <button
                  key={day}
                  onClick={() => openNewEventOnDay(day)}
                  className={`min-h-14 sm:min-h-20 rounded-lg border p-1 sm:p-2 text-left align-top transition-all hover:border-primary ${cellBg} ${
                    isToday ? "ring-2 ring-primary ring-inset" : ""
                  }`}
                >
                  <div className={`text-sm sm:text-base font-semibold mb-1 sm:mb-1.5 ${isToday ? "text-primary" : hasHoliday || isOff ? "text-red-500" : "text-gray-700"}`}>
                    {day}
                  </div>
                  <div className="space-y-1 flex flex-wrap gap-1 sm:block">
                    {dayEvents.slice(0, 2).map((ev) => (
                      <div key={ev.id} className="flex items-center gap-1.5">
                        <span className={`w-2 h-2 rounded-full shrink-0 ${typeDot[ev.type] || typeDot.OTHER}`} />
                        <span className="hidden sm:inline text-xs text-gray-700 truncate">{ev.title}</span>
                      </div>
                    ))}
                    {dayEvents.length > 2 && (
                      <div className="hidden sm:block text-xs text-gray-400">+{dayEvents.length - 2} more</div>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Sidebar — this month's activities */}
        <div className="card p-5">
          <h2 className="font-semibold text-primary mb-4">{BS_MONTH_NAMES[viewMonth - 1]} {viewYear} Activities <span className="text-xs font-normal text-gray-400">({monthEvents.length})</span></h2>
          <div className="space-y-2 max-h-[600px] overflow-y-auto">
            {monthEvents.map((ev) => (
              <div key={ev.id} className={`border rounded-lg p-3 ${typeColors[ev.type] || typeColors.OTHER}`}>
                <div className="flex items-start justify-between gap-2">
                  <div className="flex-1 min-w-0">
                    <div className="text-xs font-medium opacity-70">
                      {formatBSDateLong(ev.date)}{ev.endDate ? ` → ${formatBSDateLong(ev.endDate)}` : ""}
                    </div>
                    <div className="font-semibold text-sm truncate flex items-center gap-1">
                      {ev.isMaster && <Lock size={11} className="opacity-60 shrink-0" />}
                      {ev.title}
                    </div>
                    {ev.description && <div className="text-xs mt-0.5 opacity-80 whitespace-pre-wrap">{ev.description}</div>}
                    {ev.isMaster && <div className="text-[10px] mt-1 opacity-60 uppercase tracking-wide">National · read-only</div>}
                  </div>
                  {!ev.isMaster && (
                    <div className="flex items-center gap-0.5 shrink-0">
                      <button onClick={() => handleEdit(ev)} className="p-1 rounded hover:bg-white/60"><Edit2 size={12} /></button>
                      <button onClick={() => handleDelete(ev.id)} className="p-1 rounded hover:bg-white/60"><Trash2 size={12} /></button>
                    </div>
                  )}
                </div>
              </div>
            ))}
            {monthEvents.length === 0 && (
              <div className="text-center text-gray-400 text-sm py-8">No activities in {BS_MONTH_NAMES[viewMonth - 1]} {viewYear}.</div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
