"use client";
import { useState } from "react";
import useSWR from "swr";
import { api, getErrorMessage } from "@/lib/api";
import toast from "react-hot-toast";
import { Plus, Trash2, Printer, Shuffle, X } from "lucide-react";
import { useSchoolSubscription } from "@/hooks/useSchoolSubscription";
import { canWrite } from "@/features/subscriptions/subscriptionTypes";
import { useConfirm } from "@/components/ui/ConfirmDialog";
import type { AcademicYear, ExamType, Grade } from "@/hooks/useReferenceData";

interface Room { id: string; name: string; capacity: number; displayOrder: number }
interface RoomAllocation {
  room: { id: string; name: string; capacity: number };
  students: {
    id: string;
    name: string;
    nameNp?: string;
    rollNo: number | null;
    className: string | null;
    section: string | null;
    seatNumber?: number;
  }[];
  filled: number;
}

export default function SeatingPage() {
  const { data: subscription } = useSchoolSubscription();
  const writable = canWrite(subscription, "EXAM_SEATING");
  const confirm = useConfirm();
  const [yearChoice, setYearChoice] = useState("");
  const { data: years = [], isLoading: loadingYears, error: yearError } = useSWR<AcademicYear[]>("/academic-years");
  const selectedYear = years.find(year => year.id === yearChoice) ?? years.find(year => year.isActive) ?? years[0];
  const { data: grades = [] } = useSWR<Grade[]>(selectedYear?.isActive ? `/grades?academicYearId=${selectedYear.id}` : null);
  const { data: examTypes = [] } = useSWR<ExamType[]>(selectedYear ? `/exam-types?academicYearId=${selectedYear.id}` : null);
  const { data: roomsData, mutate: reloadRooms } = useSWR<Room[]>("/seating/rooms");
  const rooms = roomsData ?? [];
  const [selectedExam, setSelectedExam] = useState("");
  const [selectedGrades, setSelectedGrades] = useState<string[]>([]);
  const [method, setMethod] = useState<"alternating" | "sequential" | "random">("alternating");
  const allocationsPath = selectedExam && selectedYear
    ? `/seating/allocations?${new URLSearchParams({ examTypeId: selectedExam, academicYearId: selectedYear.id })}`
    : null;
  const { data: allocations = [], mutate: reloadAllocations, isLoading: loadingAllocations, error: allocationError } = useSWR<RoomAllocation[]>(allocationsPath);
  const [generating, setGenerating] = useState(false);

  // Room form
  const [showRoomForm, setShowRoomForm] = useState(false);
  const [roomName, setRoomName] = useState("");
  const [roomCapacity, setRoomCapacity] = useState("");

  const toggleGrade = (gradeId: string) => {
    setSelectedGrades((prev) =>
      prev.includes(gradeId) ? prev.filter((id) => id !== gradeId) : [...prev, gradeId]
    );
  };

  const selectAllGrades = () => {
    if (selectedGrades.length === grades.length) {
      setSelectedGrades([]);
    } else {
      setSelectedGrades(grades.map((g) => g.id));
    }
  };

  const handleAddRoom = async () => {
    if (!writable || !roomName.trim() || !roomCapacity) return;
    try {
      const room = await api.post<Room>("/seating/rooms", {
        name: roomName.trim(),
        capacity: parseInt(roomCapacity),
        displayOrder: rooms.length,
      });
      reloadRooms((prev) => [...(prev ?? []), room], { revalidate: false });
      setRoomName("");
      setRoomCapacity("");
      setShowRoomForm(false);
      toast.success("Room added");
    } catch (err) {
      toast.error(getErrorMessage(err));
    }
  };

  const handleDeleteRoom = async (id: string) => {
    if (!writable) return;
    if (!await confirm({ title: "Remove room", message: "This exam room will be removed from seating arrangements.", confirmLabel: "Remove", variant: "danger" })) return;
    try {
      await api.delete(`/seating/rooms/${id}`);
      reloadRooms((prev) => (prev ?? []).filter((r) => r.id !== id), { revalidate: false });
      toast.success("Room removed");
    } catch (err) {
      toast.error(getErrorMessage(err));
    }
  };

  const handleGenerate = async () => {
    if (!writable) return;
    if (!selectedExam || !selectedYear?.isActive || selectedGrades.length === 0) {
      toast.error("Select an exam type and at least one grade");
      return;
    }
    if (rooms.length === 0) {
      toast.error("Add at least one exam room first");
      return;
    }
    setGenerating(true);
    try {
      const result = await api.post<{ message: string }>("/seating/generate", {
        examTypeId: selectedExam,
        academicYearId: selectedYear.id,
        gradeIds: selectedGrades,
        method,
      });
      toast.success(result.message);
      await reloadAllocations();
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally { setGenerating(false); }
  };

  const handleClear = async () => {
    if (!writable || !allocationsPath || !selectedYear?.isActive) return;
    if (!await confirm({ title: "Clear seating", message: "All seat allocations for this exam will be cleared.", confirmLabel: "Clear", variant: "warning" })) return;
    try {
      await api.delete(allocationsPath);
      await reloadAllocations([], { revalidate: false });
      toast.success("Seating arrangement cleared");
    } catch (err) {
      toast.error(getErrorMessage(err));
    }
  };

  const handlePrint = async () => {
    const { printSeatingArrangement } = await import("@/lib/printUtils");
    printSeatingArrangement(allocations, selectedExamName);
  };

  const selectedExamName = examTypes.find((e) => e.id === selectedExam)?.name || "";
  const totalAllocated = allocations.reduce((sum, a) => sum + a.filled, 0);

  if (loadingYears) return <div className="card p-8 text-center text-gray-400">Loading...</div>;

  if (yearError) return <p className="card p-5 text-sm text-red-700" role="alert">Could not load academic years.</p>;

  return (
    <div>
      <div className="flex items-center justify-between mb-6 no-print">
        <div>
          <h1 className="text-2xl font-display font-bold text-primary">Exam Seating Arrangement</h1>
          <p className="text-sm text-gray-500 mt-1">Auto-generate seating plans by shuffling students across rooms</p>
        </div>
        {allocations.length > 0 && (
          <div className="flex gap-2">
            {writable && selectedYear?.isActive && <button onClick={handleClear} className="btn-ghost text-xs text-red-500">
              <Trash2 size={14} /> Clear
            </button>}
            <button onClick={handlePrint} className="btn-outline text-xs">
              <Printer size={14} /> Print
            </button>
          </div>
        )}
      </div>

      {/* Rooms management */}
      <div className="card p-5 mb-6 no-print">
        <div className="flex items-center justify-between mb-3">
          <h2 className="font-semibold text-primary">Exam Rooms ({rooms.length})</h2>
          {writable && <button onClick={() => setShowRoomForm(!showRoomForm)} className="btn-ghost text-xs">
            <Plus size={14} /> Add Room
          </button>}
        </div>

        {writable && showRoomForm && (
          <div className="flex gap-3 mb-3 items-end">
            <div>
              <label className="label">Room Name</label>
              <input className="input" value={roomName} onChange={(e) => setRoomName(e.target.value)} placeholder="e.g., Room 1" />
            </div>
            <div>
              <label className="label">Capacity</label>
              <input className="input w-24" type="number" value={roomCapacity} onChange={(e) => setRoomCapacity(e.target.value)} placeholder="30" />
            </div>
            <button onClick={handleAddRoom} className="btn-primary text-xs">Add</button>
            <button onClick={() => { setShowRoomForm(false); setRoomName(""); setRoomCapacity(""); }} className="btn-ghost text-xs"><X size={14} /></button>
          </div>
        )}

        {rooms.length === 0 ? (
          <p className="text-sm text-gray-400">No rooms defined. Add rooms before generating seating.</p>
        ) : (
          <div className="flex flex-wrap gap-2">
            {rooms.map((room) => (
              <div key={room.id} className="flex items-center gap-2 px-3 py-1.5 bg-surface rounded-lg text-sm">
                <span className="font-medium text-primary">{room.name}</span>
                <span className="text-xs text-gray-400">({room.capacity} seats)</span>
                {writable && <button onClick={() => handleDeleteRoom(room.id)} className="text-gray-300 hover:text-red-500 transition-colors">
                  <Trash2 size={12} />
                </button>}
              </div>
            ))}
            <span className="text-xs text-gray-400 self-center ml-2">
              Total: {rooms.reduce((s, r) => s + r.capacity, 0)} seats
            </span>
          </div>
        )}
      </div>

      {/* Generate controls */}
      <div className="card p-5 mb-6 no-print">
        <h2 className="font-semibold text-primary mb-3">Seating plan</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-4">
          <label className="label">
            Academic year
            <select className="input mt-1" value={selectedYear?.id ?? ""} disabled={generating} onChange={event => {
              setYearChoice(event.target.value); setSelectedExam(""); setSelectedGrades([]);
            }}>
              {!years.length && <option value="">No academic years</option>}
              {years.map(year => <option key={year.id} value={year.id}>{year.yearBS} B.S.{year.isActive ? " (Active)" : ""}</option>)}
            </select>
          </label>
          <div>
            <label className="label">Exam Type</label>
            <select aria-label="Exam type" className="input" value={selectedExam} disabled={generating} onChange={(e) => setSelectedExam(e.target.value)}>
              <option value="">Select Exam</option>
              {examTypes.map((et) => (
                <option key={et.id} value={et.id}>{et.name}</option>
              ))}
            </select>
          </div>
          {writable && selectedYear?.isActive && (<>
            <div>
              <label className="label">Shuffle Method</label>
              <select className="input" value={method} onChange={(e) => setMethod(e.target.value as typeof method)}>
                <option value="alternating">Alternating Sections</option>
                <option value="sequential">Sequential (by roll)</option>
                <option value="random">Random</option>
              </select>
            </div>
            <div className="flex items-end">
              <button onClick={handleGenerate} disabled={generating || !selectedExam || selectedGrades.length === 0}
                className="btn-primary text-sm w-full">
                <Shuffle size={16} /> {generating ? "Generating..." : "Generate Seating"}
              </button>
            </div>
          </>)}
        </div>

        {/* Grade selection */}
        {writable && selectedYear?.isActive && (
          <div>
            <div className="flex items-center gap-3 mb-2">
              <label className="label mb-0">Select Grades</label>
              <button onClick={selectAllGrades} className="text-xs text-primary hover:underline">
                {selectedGrades.length === grades.length ? "Deselect All" : "Select All"}
              </button>
            </div>
            <div className="flex flex-wrap gap-2">
              {grades.map((g) => (
                <button key={g.id} onClick={() => toggleGrade(g.id)}
                  className={`px-3 py-1 rounded-md text-xs font-medium transition-all ${
                    selectedGrades.includes(g.id)
                      ? "bg-primary text-white"
                      : "bg-white border border-gray-200 text-gray-600 hover:border-primary"
                  }`}>
                  {g.name}
                </button>
              ))}
            </div>
            {selectedGrades.length > 0 && (
              <p className="text-xs text-gray-500 mt-2">{selectedGrades.length} grade(s) selected</p>
            )}
          </div>
        )}
      </div>

      {/* Allocation results */}
      {allocations.length > 0 && (
        <div className="space-y-4">
          <div className="flex items-center justify-between no-print">
            <h2 className="font-semibold text-primary">
              Seating Plan — {totalAllocated} Students in {allocations.length} Rooms
            </h2>
          </div>

          {allocations.map((alloc) => (
            <div key={alloc.room.id} className="card overflow-hidden">
              <div className="bg-primary text-white px-4 py-2 flex items-center justify-between">
                <span className="font-semibold text-sm">{alloc.room.name}</span>
                <span className="text-xs opacity-80">{alloc.filled} / {alloc.room.capacity} seats</span>
              </div>
              <div className="overflow-x-auto"><table className="w-full text-sm">
                <thead>
                  <tr className="bg-gray-50 text-xs text-gray-500 uppercase">
                    <th className="text-left px-4 py-2">Seat</th>
                    <th className="text-left px-4 py-2">Student Name</th>
                    <th className="text-left px-4 py-2">Class</th>
                    <th className="text-left px-4 py-2">Section</th>
                    <th className="text-left px-4 py-2">Roll No.</th>
                  </tr>
                </thead>
                <tbody>
                  {alloc.students.map((stu, i) => (
                    <tr key={stu.id} className={`border-t border-gray-100 ${i % 2 === 0 ? "" : "bg-gray-50/50"}`}>
                      <td className="px-4 py-1.5 text-gray-400">{stu.seatNumber || i + 1}</td>
                      <td className="px-4 py-1.5 font-medium text-primary">{stu.name}</td>
                      <td className="px-4 py-1.5">{stu.className ?? "Unknown"}</td>
                      <td className="px-4 py-1.5">{stu.section ?? "Unknown"}</td>
                      <td className="px-4 py-1.5">{stu.rollNo ?? "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table></div>
            </div>
          ))}
        </div>
      )}

      {/* Empty state */}
      {selectedExam && loadingAllocations && <p className="card p-5 text-sm text-gray-600">Loading seating plan…</p>}
      {selectedExam && allocationError && <p className="card p-5 text-sm text-red-700" role="alert">
        Could not load seating. <button onClick={() => void reloadAllocations()} className="underline">Retry</button>
      </p>}
      {selectedExam && !loadingAllocations && !allocationError && allocations.length === 0 && (
        <div className="card p-8 text-center text-gray-400 no-print">
          No seating arrangement is recorded for this exam.
        </div>
      )}
    </div>
  );
}
