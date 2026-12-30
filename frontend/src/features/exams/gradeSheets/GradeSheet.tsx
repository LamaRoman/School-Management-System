"use client";
import { useState } from "react";
import { api } from "@/lib/api";
import { Printer, FileSpreadsheet } from "lucide-react";
import toast from "react-hot-toast";
import { printGradeSheet } from "@/lib/printUtils";
import { hasTotal, sheetFullMarks, totalCell, type SheetData } from "./gradeSheetExcel";

interface GradeSheetProps {
  sectionId: string;
  academicYearId: string;
  examTypes: { id: string; name: string; isFinal: boolean }[];
}

export default function GradeSheet({ sectionId, academicYearId, examTypes }: GradeSheetProps) {
  const [selectedExam, setSelectedExam] = useState("");
  const [data, setData] = useState<SheetData | null>(null);
  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState(false);

  // exceljs is pulled in on click, not at page load — see gradeSheetExcel.ts.
  const downloadExcel = async () => {
    if (!data) return;
    setExporting(true);
    try {
      const [{ exportGradeSheetToExcel }, school, years] = await Promise.all([
        import("./gradeSheetExcel"),
        api.get<{name:string}>("/school"),
        api.get<{id:string;yearBS:string}[]>("/academic-years"),
      ]);
      const year=years.find(y=>y.id===academicYearId);
      if(!school?.name||!year?.yearBS) throw new Error("School or academic year information unavailable");
      await exportGradeSheetToExcel(data,{schoolName:school.name,academicYearBS:year.yearBS});
    } catch (err) {
      console.error(err);
      toast.error("Could not build the Excel file");
    } finally {
      setExporting(false);
    }
  };

  const loadSheet = async (examTypeId: string) => {
    setSelectedExam(examTypeId);
    setLoading(true);
    setData(null);

    const et = examTypes.find((e) => e.id === examTypeId);
    try {
      if (et?.isFinal) {
        const result = await api.get<SheetData>(
          `/grade-sheet/final?sectionId=${sectionId}&academicYearId=${academicYearId}`
        );
        setData(result);
      } else {
        const result = await api.get<SheetData>(
          `/grade-sheet/term?sectionId=${sectionId}&examTypeId=${examTypeId}&academicYearId=${academicYearId}`
        );
        setData(result);
      }
    } catch {
      setData(null);
    } finally { setLoading(false); }
  };

  const isFinal = data?.isFinal ?? false;

  return (
    <div>
      {/* Exam selector */}
      <div className="flex items-center gap-2 mb-4 no-print flex-wrap">
        {examTypes.map((et) => (
          <button
            key={et.id}
            onClick={() => loadSheet(et.id)}
            aria-pressed={selectedExam === et.id}
            style={selectedExam===et.id?{backgroundColor:"#0f766e",color:"#fff",borderColor:"#0f766e"}:undefined}
            className={`px-4 py-2.5 rounded-lg text-sm font-semibold transition-all ${
              selectedExam === et.id
                ? "bg-teal-700 text-white"
                : "bg-white border border-slate-200 text-slate-700 hover:bg-[#e4f2ee] hover:border-teal-200"
            }`}
          >
            {et.name}
          </button>
        ))}
        {data && (
          <div className="flex flex-wrap gap-2 sm:ml-auto">
            <button onClick={downloadExcel} disabled={exporting} className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-sm font-semibold text-slate-700 hover:bg-[#e4f2ee] disabled:opacity-50">
              <FileSpreadsheet size={14} /> {exporting ? "Building..." : "Excel"}
            </button>
            <button onClick={() => printGradeSheet(data)} className="inline-flex items-center gap-2 rounded-lg bg-teal-700 px-3 py-2.5 text-sm font-semibold text-white hover:bg-teal-800">
              <Printer size={14} /> Print
            </button>
          </div>
        )}
      </div>

      {loading && (
        <div className="card p-8 text-center text-slate-500">Loading grade sheet...</div>
      )}

      {!loading && selectedExam && !data && (
        <div className="card p-8 text-center text-slate-500">No data available for this exam.</div>
      )}

      {data && (
        <>
          {/* Title */}
          <div className="text-center mb-4">
            <h2 className="text-xl font-sans font-bold text-slate-900">
              {data.gradeName} — Section {data.sectionName}
            </h2>
            <p className="text-sm text-slate-600">{data.examType} · {data.totalStudents} students</p>
          </div>

          {/* Table */}
          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
            <table className="w-full text-sm tabular-nums" style={{ borderCollapse: "collapse", minWidth: Math.max(500, 230 + data.subjects.length * 84 + (hasTotal(data) ? 90 : 0)) }}>
              <thead>
                <tr className="bg-[#edf6f3] text-slate-800">
                  <th className="px-3 py-2.5 border border-slate-200 text-center w-10">Roll</th>
                  <th className="px-3 py-2.5 border border-slate-200 text-left min-w-[120px] sticky left-0 z-10 bg-[#edf6f3] text-slate-800">Student Name</th>
                  {data.subjects.map((s) => (
                    <th key={s.id} className="px-3 py-2.5 border border-slate-200 text-center min-w-[60px]">
                      <div>{s.name}</div>
                      <div className="text-xs font-normal text-slate-600">({s.fullMarks})</div>
                    </th>
                  ))}
                  {hasTotal(data) && (
                    <th className="px-3 py-2.5 border border-slate-200 text-center bg-[#deefea] text-teal-900 min-w-[64px]">
                      <div>Total</div>
                      <div className="text-xs font-normal text-slate-600">({sheetFullMarks(data)})</div>
                    </th>
                  )}
                  <th className="px-3 py-2.5 border border-slate-200 text-center bg-[#deefea] text-teal-900 min-w-[64px]">GPA</th>
                </tr>
              </thead>
              <tbody>
                {data.rows.map((row) => (
                  <tr key={row.studentId} className="group bg-white hover:bg-[#edf6f3]">
                    <td className="px-3 py-2.5 border border-slate-200 text-center text-slate-500">{row.rollNo || "—"}</td>
                    <td className="px-3 py-2.5 border border-slate-200 font-medium sticky left-0 z-10 bg-white group-hover:bg-[#edf6f3] text-slate-800">{row.studentName}</td>
                    {row.subjects.map((s, j) => {
                      const value = isFinal ? s.weightedPercentage : s.obtained;
                      return (
                        <td key={j} className="px-3 py-2.5 border border-slate-200 text-center">
                          {s.isAbsent ? "Ab" : s.notEntered ? "—" : (value ?? "—")}
                        </td>
                      );
                    })}
                    {hasTotal(data) && (
                      <td className="px-3 py-2.5 border border-slate-200 text-center font-semibold">{totalCell(row, data)}</td>
                    )}
                    <td className="px-3 py-2.5 border border-slate-200 text-center font-bold text-teal-800">{row.incomplete ? "—" : row.gpa?.toFixed(2) ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Legend */}
          <div className="mt-3 text-xs text-slate-600 no-print">
            Ab = absent · GPA is credit-weighted, as on the report card; &quot;—&quot; while a paper is absent or not entered
            {isFinal && " · Values show weighted percentage per subject"}
          </div>
        </>
      )}
    </div>
  );
}