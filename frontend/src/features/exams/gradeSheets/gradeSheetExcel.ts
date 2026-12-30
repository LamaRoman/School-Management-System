/**
 * Grade sheet → .xlsx (W4)
 *
 * The sheet is already fully computed on the client — the same `rows`/`subjects`
 * structure that feeds `printGradeSheet` — so this needs no backend route. It
 * mirrors what is on screen exactly: same columns, same order, same "Ab" for
 * absent and "—" for a mark never entered.
 *
 * The one thing it does that the printed sheet cannot: **marks are written as
 * numbers, not text.** That is the entire point of wanting Excel rather than a
 * PDF — a teacher can sort by a column, average one, or paste a block into
 * whatever the district asks for this year. Writing "72" as a string would look
 * identical on screen and be useless for all of it.
 *
 * `exceljs` rather than SheetJS: npm's `xlsx` is frozen at 0.18.5 (SheetJS
 * distributes current builds from their own CDN), while exceljs 4.4.0 is the
 * live release. It is imported dynamically so it lands in its own chunk and
 * only downloads when someone actually clicks Excel — the pattern F8 wants for
 * the print helpers too.
 */

export interface SubjectHeader { id: string; name: string; fullMarks: number }
export interface SubjectResult {
  subjectId: string;
  obtained?: number;
  weightedPercentage?: number;
  gpa: number | null;
  isAbsent?: boolean;
  notEntered?: boolean;
  notTaken?: boolean;
}
export interface GradeSheetRow {
  studentId: string;
  studentName: string;
  rollNo: number | null;
  subjects: SubjectResult[];
  /** Term sheets only: marks obtained (an absent paper adds 0) over the student's full marks. */
  totalObtained?: number;
  totalFullMarks?: number;
  /** Credit-weighted, as on the report card. */
  gpa: number | null;
  /** Absent / not entered: the GPA is shown as "—". */
  incomplete?: boolean;
}
export interface SheetData {
  gradeName: string;
  sectionName: string;
  examType: string;
  isFinal: boolean;
  subjects: SubjectHeader[];
  rows: GradeSheetRow[];
  totalStudents: number;
}

const PRIMARY = "FF115E59";
const SUMMARY = "FFDEEFEA";
const PALE = "FFF1F7F5";
const TEXT = "FF17252C";
const LINE = "FFD5E2E0";
export interface GradeSheetContext { schoolName: string; academicYearBS: string }

/** Term sheets have a Total column; the annual sheet's cells are weighted percentages, which don't add up to a total. */
export function hasTotal(data: SheetData): boolean {
  return !data.isFinal;
}

/** Full marks of every subject on the sheet — the Total column's header. */
export function sheetFullMarks(data: SheetData): number {
  return data.subjects.reduce((a, s) => a + s.fullMarks, 0);
}

/**
 * A student's Total cell: the marks obtained, or "obtained/full" for the rare student whose
 * full marks differ from the header (an optional subject they don't take).
 */
export function totalCell(row: GradeSheetRow, data: SheetData): number | string {
  if (row.totalObtained === undefined) return "—";
  return row.totalFullMarks === sheetFullMarks(data) ? row.totalObtained : `${row.totalObtained}/${row.totalFullMarks}`;
}

/** "Ab" and "—" are deliberately strings; everything else stays a number. */
function subjectCell(s: SubjectResult, isFinal: boolean): number | string {
  if (s.notTaken) return "—";
  if (s.isAbsent) return "Ab";
  if (s.notEntered) return "—";
  const value = isFinal ? s.weightedPercentage : s.obtained;
  return value ?? "—";
}

/**
 * Builds the workbook and returns the .xlsx bytes.
 *
 * Split from the download below so the part with all the logic in it can be
 * exercised without a browser — `document` and `Blob` live on the other side of
 * this line, and nothing else does.
 */
export async function buildGradeSheetWorkbook(data: SheetData, context?: GradeSheetContext): Promise<ArrayBuffer> {
  // exceljs ships as CommonJS, so a dynamic import can hand back either the
  // module itself or a namespace object with it under `default`, depending on
  // the bundler and the runtime. Reaching straight for `.Workbook` works in one
  // and throws "not a constructor" in the other.
  const mod = await import("exceljs");
  const ExcelJS = ((mod as unknown as { default?: typeof import("exceljs") }).default ??
    mod) as typeof import("exceljs");
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "Zentara Shikshya";
  workbook.created = new Date();

  const sheet = workbook.addWorksheet(`${data.gradeName}-${data.sectionName}`.slice(0, 31), {
    views: [{ state: "frozen", ySplit: 5, xSplit: 2, showGridLines: false }],
    pageSetup: { orientation: "landscape", paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0, printTitlesRow: "1:5" },
  });
  const leading = ["Roll", "Student Name"];
  const trailing = hasTotal(data) ? ["Total", "GPA"] : ["GPA"];
  const width = leading.length + data.subjects.length + trailing.length;
  const fill = (argb: string) => ({ type: "pattern" as const, pattern: "solid" as const, fgColor: { argb } });
  const line = { style: "thin" as const, color: { argb: LINE } };
  const border = { top: line, left: line, bottom: line, right: line };
  const tenant = context?.schoolName?.trim() || "School";
  const academicYear = context?.academicYearBS?.trim() || "Not specified";
  // School, academic year/class and exam are visible context, never raw IDs.
  const titleRows = [
    { text: tenant, size: 16, bg: PRIMARY, fg: "FFFFFFFF", height: 30 },
    { text: `${data.examType} — Grade Sheet`, size: 14, bg: SUMMARY, fg: TEXT, height: 26 },
    { text: `Academic year ${academicYear}${context?.academicYearBS ? " B.S." : ""} · Class ${data.gradeName} · Section ${data.sectionName} · ${data.totalStudents} students`, size: 11, bg: PALE, fg: TEXT, height: 24 },
  ];
  titleRows.forEach((row, idx) => {
    const rowNo = idx + 1;
    sheet.mergeCells(rowNo, 1, rowNo, width);
    const cell = sheet.getCell(rowNo, 1);
    cell.value = row.text; // string, not an Excel formula
    cell.font = { bold: idx < 2, name: "Calibri", size: row.size, color: { argb: row.fg } };
    cell.fill = fill(row.bg);
    cell.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
    sheet.getRow(rowNo).height = row.height;
  });

  // Two-row header retains exact subject names and full marks.
  const headerRow = sheet.addRow([...leading, ...data.subjects.map(s => s.name), ...trailing]);
  const fullMarksRow = sheet.addRow([...leading.map(() => ""), ...data.subjects.map(s => `(${s.fullMarks})`), ...trailing.map(t => t === "Total" ? `(${sheetFullMarks(data)})` : "")]);
  const subjectWidths = data.subjects.map(s => Math.min(26, Math.max(14, Math.ceil(s.name.length * .65) + 3)));
  const nameWidth = Math.min(42, Math.max(26, ...data.rows.map(r => Math.ceil(r.studentName.length * .9) + 3)));
  headerRow.height = Math.max(28, ...data.subjects.map((s,i) => 14 * Math.max(2, Math.ceil(s.name.length / Math.max(8,subjectWidths[i]-2)))));
  fullMarksRow.height = 19;
  for (const row of [headerRow, fullMarksRow]) row.eachCell({includeEmpty:true}, (cell,col) => {
    const isTrailing = col > leading.length + data.subjects.length;
    cell.fill = fill(isTrailing ? SUMMARY : PRIMARY);
    cell.font = { name:"Calibri", bold:row===headerRow, color:{argb:isTrailing?TEXT:"FFFFFFFF"}, size:row===headerRow?11:10 };
    cell.alignment = { horizontal:col===2?"left":"center", vertical:"middle", wrapText:true };
    cell.border = border;
  });
  for (let col=1;col<=leading.length;col++) sheet.mergeCells(headerRow.number,col,fullMarksRow.number,col);
  sheet.mergeCells(headerRow.number,width,fullMarksRow.number,width);
  // Exact backend numeric values remain numeric; absent/missing remain literal text. Never formulas.
  for (const row of data.rows) {
    const values: (string | number | null)[] = [row.rollNo??"—", row.studentName, ...row.subjects.map(s=>subjectCell(s,data.isFinal)), ...(hasTotal(data)?[totalCell(row,data)]:[]), row.incomplete?"—":row.gpa??"—"];
    const added=sheet.addRow(values);
    added.height = Math.max(20, 15*Math.ceil(row.studentName.length/Math.max(12,nameWidth-3)));
    added.eachCell({includeEmpty:true},(cell,col)=>{
      const isTrailing=col>leading.length+data.subjects.length;
      cell.border=border;
      cell.font={name:"Calibri",size:11,bold:isTrailing,color:{argb:TEXT}};
      if(isTrailing) cell.fill=fill(PALE);
      cell.alignment={horizontal:col===2?"left":"center",vertical:"middle",wrapText:col===2||typeof cell.value==="string"};
      if(typeof cell.value==="number") cell.numFmt=col===width?"0.00":Number.isInteger(cell.value)?"0":"0.00########";
    });
  }
  // Responsive Excel column widths: users can horizontally scroll dense sheets while names wrap.
  sheet.columns.forEach((column,i)=>{
    if(i===0) column.width=8;
    else if(i===1) column.width=nameWidth;
    else if(i<2+data.subjects.length) column.width=subjectWidths[i-2];
    else column.width=i===width-1?10:14;
  });
  const mergedTextCapacity = [8,nameWidth,...subjectWidths,...trailing.map(t=>t==="GPA"?10:14)].reduce((a,b)=>a+b,0);
  titleRows.forEach((row,i)=>{sheet.getRow(i+1).height=Math.max(row.height,Math.ceil(row.text.length/Math.max(25,mergedTextCapacity-8))*row.size*1.45);});

  return workbook.xlsx.writeBuffer() as Promise<ArrayBuffer>;
}

export function gradeSheetFilename(data: SheetData): string {
  return `${data.gradeName}-${data.sectionName}_${data.examType}`
    .replace(/[^a-z0-9\-_]+/gi, "_")
    .replace(/_+/g, "_");
}

export async function exportGradeSheetToExcel(data: SheetData, context?: GradeSheetContext): Promise<void> {
  const buffer = await buildGradeSheetWorkbook(data, context);
  const blob = new Blob([buffer], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `${gradeSheetFilename(data)}.xlsx`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  // Revoked on the next tick — revoking synchronously can cancel the download
  // in some browsers before it has started reading the blob.
  setTimeout(() => URL.revokeObjectURL(url), 0);
}
