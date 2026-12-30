import { buildBatchReportCardHtml, buildReportCardHtml, defaultColumnSettings, normalizeReportCardDesign } from "../../modules/reportCardPreview/reportCardHtml";
import { updateSchema } from "../../modules/exams/reportCards/reportCardSettings.validation";

const sample = {
  school: { name: "Demo & Academy", nameNp: "विद्यालय", address: "Demo address", logo: "javascript:alert(1)" },
  student: { name: "<Demo Student>", className: "V", section: "A", rollNo: 1, dateOfBirth: "2073-01-01" },
  academicYear: "2083", examType: "First Terminal", isTermReport: true, paperSize: "A5",
  subjects: [
    { subjectName: "English", creditHour: 4, theoryGrade: "A", practicalGrade: "B+", finalGrade: "A", gradePoint: 3.6 },
    { subjectName: "Mathematics", creditHour: 4, theoryGrade: "B", practicalGrade: null, finalGrade: "B", gradePoint: 2.8 },
  ], overallGpa: "3.20", attendance: { presentDays: 42, totalDays: 45 }, remarks: "Work & review",
};
const alternatives = ["MODERN_ACADEMIC", "REFINED_CLASSIC"] as const;

describe("additional report-card designs", () => {
  it.each(alternatives)("accepts only supported selections including %s", design => {
    expect(updateSchema.safeParse({ design }).success).toBe(true);
    expect(updateSchema.safeParse({ design: "unknown" }).success).toBe(false);
  });
  describe.each(alternatives)("%s", design => {
    const cols = { ...defaultColumnSettings, design };
    it.each(["A4", "A5"])("renders %s with preserved data, grade and attendance", paperSize => {
      const html = buildReportCardHtml({ ...sample, paperSize }, "color", cols, [{ categoryName: "Participation", grade: "A" }]);
      expect(html).toContain('data-report-design="' + design + '"');
      expect(html).toContain("rc-" + paperSize.toLowerCase());
      for (const text of ["Demo &amp; Academy","&lt;Demo Student&gt;","English","Mathematics","Credit Hr.","Theory","Prac.","Final Grade","Grade Point","3.20","42 / 45","Participation","Ab = Absent","Class Teacher","Exam Coordinator","Principal","Date of Issue"]) expect(html).toContain(text);
      expect(html).not.toContain('src="javascript:');
      expect(html).not.toContain("Work &amp; review");
      expect(html).not.toContain(">Comments<");
    });
    it.each([[2.5, "2.50"], [3.7, "3.70"], [3.4, "3.40"], [4, "4.00"], [0, "0.00"], [3.14, "3.14"], [null, "—"], ["", "—"]])("displays overall GPA %s as %s, preserving missing GPA", (overallGpa, display) => {
      const html = buildReportCardHtml({ ...sample, overallGpa }, "color", cols);
      expect(html).toContain(`<span>Grade Points Average</span><strong>${display}</strong>`);
    });
    it("honors hidden columns, attendance, comments, promotion and school-name configuration", () => {
      const html = buildReportCardHtml({ ...sample, promoted: true, promotedTo: "VI" }, "bw", {
        ...cols, showTheoryPrac:false, showGrade:false, showGpa:false, showAttendance:false, showPromotion:false, showNepaliName:true,
      });
      expect(html).toContain("rc-bw");
      expect(html).toContain("विद्यालय");
      expect(html).toContain("Grade Points Average");
      expect(html).not.toContain(">Theory</th>");
      expect(html).not.toContain(">Prac.</th>");
      expect(html).not.toContain(">Final Grade</th>");
      expect(html).not.toContain(">Grade Point</th>");
      expect(html).not.toContain("42 / 45");
      expect(html).not.toContain("Work &amp; review");
      expect(html).not.toContain("✓ Promoted to Class VI");
    });
    it("preserves distinct unavailable marks, annual and final attendance and promotion", () => {
      const report = { ...sample, isTermReport:false, finalTermAttendance:{presentDays:20,totalDays:21}, annualAttendancePending:true, promoted:true, promotedTo:"VI", subjects:[{ ...sample.subjects[0], isAbsent:true },{ ...sample.subjects[1], notEntered:true }] };
      const html = buildReportCardHtml(report,"color",cols);
      expect(html).toContain("GPA pending until required marks are entered");
      expect(html).toContain("Final Terminal attendance");
      expect(html).toContain("20 / 21");
      expect(html).toContain("Annual attendance");
      expect(html).toContain("Pending");
      expect(html).toContain("✓ Promoted to Class VI");
      expect(html).toContain(">Ab</td>");
      expect(html).toContain(">—</td>");
    });
    it("never shows a promotion on a term card even when supplied", () => {
      const html=buildReportCardHtml({...sample,promoted:true,promotedTo:"IX"},"color",cols);
      expect(html).not.toContain("✓ Promoted to Class IX");
    });
    it("uses the same styles in single and batch print", () => {
      const html = buildBatchReportCardHtml([sample,sample], "bw", cols);
      expect(html).toContain(".rc-new.rc-bw");
      expect(html).toContain("<!--report-card-break-->");
      expect(html.match(new RegExp('data-report-design="' + design + '"','g'))?.length).toBe(2);
    });
  });
  it("retires legacy choices, maps saved values safely, and defaults to Design A", () => {
    expect(defaultColumnSettings.design).toBe("MODERN_ACADEMIC");
    expect(normalizeReportCardDesign("DESIGN_1")).toBe("MODERN_ACADEMIC");
    expect(normalizeReportCardDesign("DESIGN_2")).toBe("REFINED_CLASSIC");
    expect(updateSchema.safeParse({design:"DESIGN_1"}).success).toBe(false);
    expect(updateSchema.safeParse({design:"DESIGN_2"}).success).toBe(false);
    expect(buildReportCardHtml(sample,"color")).toContain('data-report-design="MODERN_ACADEMIC"');
    expect(buildReportCardHtml(sample,"bw",{...defaultColumnSettings,design:normalizeReportCardDesign("DESIGN_2")})).toContain('data-report-design="REFINED_CLASSIC"');
  });
});
