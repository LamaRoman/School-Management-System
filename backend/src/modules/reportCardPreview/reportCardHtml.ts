import { additionalReportCardStyles, buildAdditionalReportCardHtml } from "./reportCardModernHtml";

function isSafeLogoUrl(url: string): boolean {
  if (!url) return false;
  if (/^data:image\/(?:png|jpe?g|webp|gif);base64,/i.test(url)) return true;
  return false;
}

// Old persisted values are mapped by the migration; the defensive read fallback
// never renders a retired design.
export function normalizeReportCardDesign(value: unknown): ReportCardColumnSettings["design"] {
  return value === "REFINED_CLASSIC" || value === "DESIGN_2" ? "REFINED_CLASSIC" : "MODERN_ACADEMIC";
}

export interface ReportCardColumnSettings {
  design: "MODERN_ACADEMIC" | "REFINED_CLASSIC";
  showTheoryPrac: boolean;
  showGrade: boolean;
  showGpa: boolean;
  showAttendance: boolean;
  showAnnualAttendance: boolean;
  showPromotion: boolean;
  showNepaliName: boolean;
  logoPosition: "left" | "center" | "center-inline" | "right";
  logoSize: "small" | "medium" | "large";
}

export const defaultColumnSettings: ReportCardColumnSettings = {
  design: "MODERN_ACADEMIC",
  showTheoryPrac: true,
  showGrade: true,
  showGpa: true,
  showAttendance: true,
  showAnnualAttendance: true,
  showPromotion: true,
  showNepaliName: false,
  logoPosition: "center",
  logoSize: "medium",
};

/** Render the selected A/B layout using the existing report data, without recalculation. */
export function buildReportCardHtml(
  reportData: any,
  mode: "color" | "bw",
  cols: ReportCardColumnSettings = defaultColumnSettings,
  observations: any[] | null = null,
): string {
  const rawLogo = reportData.school?.logo || "";
  const design = normalizeReportCardDesign(cols.design);
  return buildAdditionalReportCardHtml(reportData, mode, { ...cols, design }, observations, isSafeLogoUrl(rawLogo) ? rawLogo : "");
}

export function buildBatchReportCardHtml(
  reportDataArray: any[],
  mode: "color" | "bw",
  cols: ReportCardColumnSettings = defaultColumnSettings,
): string {
  const pages = reportDataArray
    .map((reportData, index) => {
      const singleHtml = buildReportCardHtml(
        reportData,
        mode,
        cols,
        reportData._observations || null,
      );
      const bodyMatch = singleHtml.match(/<body>([\s\S]*)<\/body>/);
      const bodyContent = bodyMatch ? bodyMatch[1] : "";
      const pageBreak =
        index < reportDataArray.length - 1 ? `page-break-after: always;` : "";
      return `<div style="${pageBreak}">${bodyContent}</div>`;
    })
    .join("<!--report-card-break-->");

  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data: https:; font-src data:;">
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    body { font-family: 'Segoe UI', 'Noto Sans', Arial, sans-serif; color: #333; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    @page { margin: 0; }
    table { border-collapse: collapse; width: 100%; table-layout: fixed; }${additionalReportCardStyles}
  </style>
</head>
<body>
  ${pages}
</body>
</html>`;
}
