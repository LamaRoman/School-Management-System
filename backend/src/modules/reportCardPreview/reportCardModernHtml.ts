import NepaliDate from "nepali-date-converter";
import { GRADING_SCALE } from "../exams/grading/grading.service";
import type { ReportCardColumnSettings } from "./reportCardHtml";

function esc(value: unknown): string {
  return value == null ? "" : String(value).replace(/&/g, "&amp;")
    .replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#x27;");
}

// Scoped identically in single report and batch documents. No app CSS, external
// fonts, JavaScript, or remote resources beyond the existing approved school logo.
export const additionalReportCardStyles = `
.rc-new { box-sizing:border-box; width:calc(100% - 10mm); max-width:138mm; margin:5mm auto; min-height:196mm;
  padding:4.5mm; display:flex; flex-direction:column; font:11px/1.28 Arial,"Noto Sans",sans-serif;
  color:var(--ink); background:#fff; overflow-wrap:anywhere;
  --ink:#13253a; --accent:#0f766e; --accent-dark:#115e59; --muted:#475569;
  --line:#dce4e9; --soft:#e4f2ee; --stripe:#f8fafb; --panel:#f3faf8; --strong-line:#b7d5cf; }
.rc-new.rc-a4 { width:calc(100% - 16mm); max-width:194mm; margin:8mm auto; min-height:275mm; padding:6mm; font-size:14px; }
.rc-new.rc-classic { --ink:#1a3a5c; --accent:#1a3a5c; --accent-dark:#1a3a5c; --muted:#42566a;
  --line:#b2c0cb; --soft:#f0f4f8; --stripe:#fff; --panel:#fff; --strong-line:#8ba0b1;
  border:1px solid var(--accent); padding:4mm 4.5mm; }
.rc-new.rc-classic.rc-a4 { padding:6mm; }
.rc-new.rc-modern { border-top:0; padding-top:2.5mm; }
.rc-new.rc-bw { --ink:#000; --accent:#000; --accent-dark:#000; --muted:#000; --line:#000; --soft:#fff;
  --stripe:#fff; --panel:#fff; --strong-line:#000; }
.rc-new.rc-bw.rc-modern { border-top:0; }
.rc-new *, .rc-new *::before { box-sizing:border-box; }
.rc-new .rc-school-header { text-align:center; padding-bottom:.9em; }
.rc-new .rc-header-side, .rc-new .rc-header-inline { display:flex; align-items:center; justify-content:center; gap:10px; }
.rc-new .rc-header-side .rc-school-details { flex:1; text-align:left; min-width:0; }
.rc-new .rc-header-right .rc-school-details { text-align:right; }
.rc-new .rc-header-inline .rc-school-details { min-width:0; text-align:center; }
.rc-new .rc-logo { object-fit:contain; flex-shrink:0; display:inline-block; }
.rc-new.rc-bw .rc-logo { filter:grayscale(1); }
.rc-new .rc-school-name { font-size:1.88em; line-height:1.15; font-weight:700; margin:0 0 .15em; letter-spacing:-.025em; }
.rc-new .rc-school-np { font-size:1.03em; margin:0 0 .15em; }
.rc-new .rc-school-address { font-size:.91em; color:var(--muted); margin:0 0 .25em; }
.rc-new .rc-title { color:var(--accent-dark); font-size:1.25em; text-transform:uppercase; font-weight:700; letter-spacing:.075em; margin:.25em 0 .18em; }
.rc-new .rc-period { font-size:1em; font-weight:600; color:var(--muted); }
.rc-new.rc-classic .rc-school-name, .rc-new.rc-classic .rc-title { font-family:Georgia,"Noto Serif",serif; letter-spacing:0; color:var(--accent); }
.rc-new.rc-classic .rc-title { letter-spacing:.1em; }
.rc-new.rc-classic .rc-school-header { border-bottom:3px double var(--accent); margin-bottom:.35em; }
.rc-new .rc-info { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:.55em .9em; border-top:1px solid var(--line); border-bottom:1px solid var(--line); padding:.65em 0 .8em; }
.rc-new.rc-classic .rc-info { border-top:0; }
.rc-new .rc-info > div:first-child { grid-column:span 2; }
.rc-new .rc-info span { display:block; color:var(--muted); font-size:.86em; margin-bottom:.2em; }
.rc-new .rc-info b { font-size:1em; font-weight:600; }
.rc-new table { border-collapse:collapse; width:100%; table-layout:fixed; }
.rc-new { --row-max:31px; }
.rc-new.rc-a4 { --row-max:42px; }
.rc-new .rc-subjects { margin-top:.9em; flex:1 0 auto; max-height:calc((var(--subject-count) + 1) * var(--row-max)); }
.rc-new .rc-subjects th,.rc-new .rc-subjects td { vertical-align:middle; }
.rc-new .rc-subjects th { font-size:.85em; line-height:1.13; font-weight:700; background:var(--soft); color:var(--accent-dark); padding:.62em .2em; text-align:center; border-bottom:1px solid var(--strong-line); }
.rc-new .rc-subjects td { font-size:.98em; padding:.58em .28em; text-align:center; border-bottom:1px solid var(--line); }
.rc-new .rc-subjects th:nth-child(2), .rc-new .rc-subjects td:nth-child(2) { text-align:left; padding-left:.55em; }
.rc-new .rc-serial { width:6%; } .rc-new .rc-subject { width:32%; } .rc-new .rc-credit { width:11%; }
.rc-new .rc-subjects tr:nth-child(even) td { background:var(--stripe); }
.rc-new .rc-grade { font-weight:700; color:var(--accent-dark); }
.rc-new.rc-classic .rc-subjects th, .rc-new.rc-classic .rc-subjects td { border:1px solid var(--line); }
.rc-new .rc-summary { margin:.9em 0 .75em; display:flex; gap:.55em; flex-wrap:wrap; }
.rc-new .rc-metric { flex:1 1 30%; border:1px solid var(--strong-line); background:var(--panel); border-radius:4px; padding:.65em .75em; display:flex; gap:.35em; align-items:center; justify-content:space-between; color:var(--accent-dark); }
.rc-new .rc-metric span { font-weight:600; font-size:.9em; }
.rc-new .rc-metric strong { font-size:1.47em; white-space:nowrap; }
.rc-new .rc-pending { font-size:.82em; font-weight:400; display:block; margin-top:.2em; }
.rc-new.rc-classic .rc-summary { gap:0; border:1px solid var(--strong-line); }
.rc-new.rc-classic .rc-metric { border:0; border-right:1px solid var(--line); border-radius:0; }
.rc-new.rc-classic .rc-metric:last-child { border-right:0; }
.rc-new .rc-lower { display:grid; grid-template-columns:1fr; gap:.7em; margin-bottom:.7em; }
.rc-new .rc-lower.rc-one { grid-template-columns:minmax(0,1fr); width:43.5%; }
.rc-new .rc-lower h3,.rc-new .rc-scale-title { font-size:.93em; font-weight:700; margin:0 0 .35em; color:var(--accent-dark); }
.rc-new .rc-observation { display:flex; gap:.5em; justify-content:space-between; border-bottom:1px solid var(--line); padding:.23em 0; font-size:.92em; }

.rc-new.rc-classic .rc-lower { border:1px solid var(--line); gap:0; }
.rc-new.rc-classic .rc-lower > div { padding:.55em .65em; }
.rc-new.rc-classic .rc-lower > div+div { border-left:1px solid var(--line); }
.rc-new .rc-scale { text-align:center; font-size:.72em; }
.rc-new .rc-scale th,.rc-new .rc-scale td { border:1px solid var(--line); padding:.34em .1em; }
.rc-new .rc-scale th { background:var(--soft); color:var(--accent-dark); }
.rc-new .rc-scale tr th:first-child { width:15%; }
.rc-new .rc-absent { font-size:.8em; color:var(--muted); margin:.35em 0; }
.rc-new .rc-promo { border:1px solid var(--strong-line); background:var(--panel); text-align:center; color:var(--accent-dark); font-weight:700; padding:.45em; margin:.35em 0; }
.rc-new .rc-signatures { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:1.4em; margin-top:auto; padding-top:36px; align-items:end; }
.rc-new .rc-signature { border-top:1px solid var(--strong-line); padding-top:.4em; font-size:.84em; text-align:center; font-weight:600; }
.rc-new .rc-issue { font-size:.82em; color:var(--muted); margin-top:1em; }
.rc-new.rc-compact { padding:3.5mm; font-size:10px; }
.rc-new.rc-a4.rc-compact { padding:6mm; font-size:14px; }
.rc-new.rc-modern.rc-compact { padding-top:2.5mm; }
.rc-new.rc-modern.rc-a4.rc-compact { padding-top:4mm; }
.rc-new.rc-compact .rc-school-name { font-size:1.72em; }
.rc-new.rc-compact .rc-period { font-size:.95em; }
.rc-new.rc-compact .rc-issue { margin-top:.65em; }
.rc-new.rc-compact.rc-classic .rc-lower > div { padding:.4em .5em; }
.rc-new.rc-compact .rc-promo { padding:.3em; margin:.2em 0; }
.rc-new.rc-compact .rc-school-header { padding-bottom:.45em; }
.rc-new.rc-compact .rc-subjects td { padding:.52em .25em; }
.rc-new.rc-compact .rc-subjects th { padding:.65em .25em; }
.rc-new.rc-compact .rc-summary { margin:.85em 0; }
.rc-new.rc-compact .rc-metric { padding:.6em .65em; }
.rc-new.rc-compact .rc-info { padding:.7em 0; gap:.55em .9em; }
.rc-new.rc-compact .rc-signatures { padding-top:42px; }
.rc-new.rc-compact .rc-lower { margin-bottom:.65em; }
.rc-new.rc-compact .rc-scale { font-size:.78em; }
.rc-new.rc-compact .rc-scale td,.rc-new.rc-compact .rc-scale th { padding:.40em .12em; }
.rc-new.rc-a4 .rc-signatures { padding-top:48px; }
.rc-new.rc-a4.rc-compact .rc-signatures { padding-top:55px; }
.rc-new.rc-dense-final.rc-a5 .rc-subjects td { padding:.40em .22em; }
.rc-new.rc-dense-final.rc-a5 .rc-summary { margin:.6em 0; }
.rc-new.rc-dense-final.rc-a5 .rc-promo { padding:.28em; margin:.15em 0; }
.rc-new.rc-dense-final.rc-a5 .rc-lower { margin-bottom:.4em; }
/* Compact only when real content needs it; never compress empty observations. */
.rc-new.rc-high-density.rc-a4 { font-size:12.75px; }
.rc-new.rc-high-density .rc-subjects td { padding:.30em .22em; }
.rc-new.rc-high-density .rc-subjects th { padding:.45em .22em; }
.rc-new.rc-high-density .rc-info { padding:.45em 0; gap:.35em .7em; }
.rc-new.rc-high-density .rc-summary { margin:.5em 0; }
.rc-new.rc-high-density .rc-metric { padding:.42em .5em; }
.rc-new.rc-high-density .rc-observation { padding:.10em 0; }
.rc-new.rc-high-density .rc-lower { margin-bottom:.4em; }
.rc-new.rc-high-density.rc-classic .rc-lower > div { padding:.25em .4em; }
.rc-new.rc-high-density .rc-scale td,.rc-new.rc-high-density .rc-scale th { padding:.3em .12em; }
@media print { .rc-new { break-inside:avoid-page; } .rc-new tr { break-inside:avoid; } }
`;

export function buildAdditionalReportCardHtml(report: any, mode: "color" | "bw", cols: ReportCardColumnSettings, observations: any[] | null, safeLogo: string): string {
  const classic = cols.design === "REFINED_CLASSIC";
  const a5 = report.paperSize === "A5";
  const subjects = report.subjects ?? [];
  const hasPractical = cols.showTheoryPrac && subjects.some((s: any) => s.practicalGrade !== null);
  const missing = subjects.some((s: any) => s.notEntered);
  const gpaPending = missing || subjects.some((s: any) => s.isAbsent);
  const logoSizes: Record<string, number> = a5 ? { small:28, medium:40, large:100 } : { small:35, medium:55, large:120 };
  const logoSize = logoSizes[cols.logoSize] ?? logoSizes.medium;
  const logo = safeLogo ? `<img class="rc-logo" src="${esc(safeLogo)}" alt="School logo" width="${logoSize}" height="${logoSize}" />` : "";
  const title = `<h1 class="rc-title">Report Card</h1><p class="rc-period">${esc(report.examType)} · ${esc(report.academicYear)} B.S.</p>`;
  const school = `<div class="rc-school-details"><h2 class="rc-school-name">${esc(report.school?.name)}</h2>${cols.showNepaliName && report.school?.nameNp ? `<p class="rc-school-np">${esc(report.school.nameNp)}</p>` : ""}${report.school?.address ? `<p class="rc-school-address">${esc(report.school.address)}</p>` : ""}${title}</div>`;
  const pos = cols.logoPosition;
  let headerBrand = logo + school;
  if (logo && pos === "left") headerBrand = `<div class="rc-header-side">${logo}${school}</div>`;
  if (logo && pos === "right") headerBrand = `<div class="rc-header-side rc-header-right">${school}${logo}</div>`;
  if (logo && pos === "center-inline") headerBrand = `<div class="rc-header-inline">${logo}${school}</div>`;
  const header = `<header class="rc-school-header">${headerBrand}</header>`;
  const info = [
    ["Student", report.student?.name || "—"],
    ["Class / Section", [report.student?.className, report.student?.section].filter(Boolean).join(" / ") || "—"],
    ["Roll No.", report.student?.rollNo || "—"],
    ["DOB", report.student?.dateOfBirth || "—"],
    ["Examination", report.examType || "—"],
  ].map(([label, value]) => `<div><span>${esc(label)}</span><b>${esc(value)}</b></div>`).join("");
  const th = [
    '<th scope="col" class="rc-serial">S.N.</th>', '<th scope="col" class="rc-subject">Subject</th>', '<th scope="col" class="rc-credit">Credit Hr.</th>',
    ...(hasPractical ? ['<th scope="col">Theory</th>', '<th scope="col">Prac.</th>'] : []),
    ...(cols.showGrade ? ['<th scope="col">Final Grade</th>'] : []),
    ...(cols.showGpa ? ['<th scope="col">Grade Point</th>'] : []),
  ].join("");
  const gradeValue = (s: any, value: unknown) => s.isAbsent ? "Ab" : s.notEntered ? "—" : esc(value);
  const rows = subjects.map((s: any, i: number) => `<tr><td>${i + 1}</td><td>${esc(s.subjectName)}</td><td>${esc(s.creditHour)}</td>${hasPractical ? `<td>${gradeValue(s,s.theoryGrade)}</td><td>${s.practicalGrade === null ? "—" : gradeValue(s,s.practicalGrade)}</td>` : ""}${cols.showGrade ? `<td class="rc-grade">${gradeValue(s,s.finalGrade)}</td>` : ""}${cols.showGpa ? `<td>${gradeValue(s,s.gradePoint)}</td>` : ""}</tr>`).join("");
  const metric = (label: string, value: string, note = "") => `<div class="rc-metric"><span>${esc(label)}${note ? `<small class="rc-pending">${esc(note)}</small>` : ""}</span><strong>${esc(value)}</strong></div>`;
  // Display precision only: the API and credit-weighted calculation stay numeric.
  const rawGpa = report.overallGpa;
  const gpa = typeof rawGpa === "number" || (typeof rawGpa === "string" && rawGpa.trim() !== "") ? Number(rawGpa) : NaN;
  const metrics = [metric("Grade Points Average",gpaPending || !Number.isFinite(gpa) ? "—" : gpa.toFixed(2), missing ? "GPA pending until required marks are entered" : "")];
  const att = (label: string, value?: {presentDays:number;totalDays:number}) => metric(label, value ? `${value.presentDays} / ${value.totalDays}` : "Pending");
  if (cols.showAttendance) {
    if (report.isTermReport === false) {
      metrics.push(att("Final Terminal attendance",report.finalTermAttendance));
      if (cols.showAnnualAttendance) metrics.push(att("Annual attendance",report.annualAttendancePending ? undefined : report.attendance));
    } else if (report.attendance) metrics.push(att("Attendance", report.attendance));
  }
  const obs = observations?.length ? `<div><h3>General Observation</h3>${observations.map(o => `<div class="rc-observation"><span>${esc(o.categoryName)}</span><b>${esc(o.grade)}</b></div>`).join("")}</div>` : "";
  const lower = obs ? `<div class="rc-lower rc-one">${obs}</div>` : "";
  const showPromotion = report.isTermReport === false && cols.showPromotion && report.promoted === true;
  const destination = String(report.promotedTo ?? "").trim();
  const promotionLabel = destination ? (/^Promoted\b/i.test(destination) ? destination : `Promoted to ${/^(Grade|Class)\b/i.test(destination) ? destination : `Class ${destination}`}`) : "Promoted";
  const promo = showPromotion ? `<div class="rc-promo">✓ ${esc(promotionLabel)}</div>` : "";
  const gradeScale = `<h3 class="rc-scale-title">Grading and Marking System</h3><table class="rc-scale" aria-label="Grading and Marking System"><thead><tr><th scope="col">Grade</th>${GRADING_SCALE.map(r => `<th scope="col">${esc(r.grade)}</th>`).join("")}</tr></thead><tbody><tr><th scope="row">Range %</th>${GRADING_SCALE.map((r,i) => `<td>${esc(i === 0 ? `${r.min}–100` : `${r.min}–<${GRADING_SCALE[i-1].min}`)}</td>`).join("")}</tr><tr><th scope="row">Point</th>${GRADING_SCALE.map(r=>`<td>${esc(r.gpa?.toFixed(1) ?? "—")}</td>`).join("")}</tr></tbody></table><p class="rc-absent">Ab = Absent</p>`;
  const observationCount = observations?.length ?? 0;
  const denseFinal = report.isTermReport === false && (showPromotion || cols.showAnnualAttendance);
  const compact = subjects.length >= 10 || observationCount >= 5 || (a5 && subjects.length >= 8 && (classic || denseFinal || observationCount >= 4)) || (!a5 && denseFinal && observationCount >= 4);
  const highDensity = subjects.length >= 10 && observationCount >= 4;
  const content = `<div data-report-design="${cols.design}" class="rc-new ${classic ? "rc-classic" : "rc-modern"} ${a5 ? "rc-a5" : "rc-a4"} ${mode === "bw" ? "rc-bw" : ""} ${compact ? "rc-compact" : ""} ${denseFinal ? "rc-dense-final" : ""} ${highDensity ? "rc-high-density" : ""}" style="--subject-count:${subjects.length}">
    ${header}<div class="rc-info">${info}</div><table class="rc-subjects"><thead><tr>${th}</tr></thead><tbody>${rows}</tbody></table>
    <div class="rc-summary">${metrics.join("")}</div>${lower}${gradeScale}${promo}
    <div class="rc-signatures">${["Class Teacher","Exam Coordinator","Principal"].map(role=>`<div class="rc-signature">${role}</div>`).join("")}</div>
    <p class="rc-issue">Date of Issue: ${esc(new NepaliDate().format("YYYY-MM-DD"))}</p>
  </div>`;
  return `<!DOCTYPE html><html><head><meta charset="UTF-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data: https:; font-src data:;"><style>*{margin:0;padding:0;box-sizing:border-box}body{font-family:Arial,'Noto Sans',sans-serif;-webkit-print-color-adjust:exact;print-color-adjust:exact}@page{margin:0}${additionalReportCardStyles}</style></head><body>${content}</body></html>`;
}
