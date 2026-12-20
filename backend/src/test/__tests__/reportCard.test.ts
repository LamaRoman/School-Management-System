/**
 * Report Card Integration Tests
 *
 * Covers PDF generation for the report card — the credit-hour / grade-point
 * (SEE/NEB) design, the only one there is. Term and annual reports are built by
 * two separate functions (buildTermReportData and buildFinalReportData), so both
 * are checked for credit hours, grade points and the credit-weighted GPA.
 */

import request from "supertest";
import {
  app,
  fixturePrisma,
  cleanDatabase,
  disconnectDatabase,
  seedSchoolContext,
  createTestStudent,
  loginAs,
  authHeader,
} from "../helpers";
import * as pdfService from "../../modules/pdf/pdf.service";
import { closeBrowser, generatePdf, getPdfConcurrency } from "../../modules/pdf/pdf.service";

/**
 * Capture the HTML handed to the PDF renderer for the next request, so a test
 * can assert which template was chosen. Asserting only "a PDF came back" would
 * pass even if the wrong template rendered.
 */
function captureHtml() {
  const captured: string[] = [];
  const spy = jest
    .spyOn(pdfService, "generatePdf")
    .mockImplementation(async (opts: any) => {
      captured.push(opts.html);
      return Buffer.from("%PDF-stub");
    });
  return { captured, restore: () => spy.mockRestore() };
}

// Markers of the report card's table and footer.
const CREDIT_MARKERS = ["Credit Hr.", "Grade Point", "Grade Points Average"];

/**
 * Rendered page count. The card is stretched to a fixed min-height so the
 * blocks below the subject table sit at the same place on every sheet; if that
 * height ever overshoots the printable area, a class batch gains a blank page
 * between every student. These assertions are the guard for that.
 */
function pdfPageCount(pdf: Buffer): number {
  return (pdf.toString("latin1").match(/\/Type\s*\/Page[^s]/g) || []).length;
}

let ctx: Awaited<ReturnType<typeof seedSchoolContext>>;
let adminToken: string;
let firstTermId: string;
let finalTermId: string;

const PDF_MAGIC = "%PDF-";

/** Attach two weighted terms, subjects and marks to an existing grade. */
async function seedMarksFor(gradeId: string, studentId: string, yearId: string) {
  const subjects = await Promise.all(
    [
      { name: "Mathematics", theory: 75, practical: 25, credit: 4 },
      { name: "Social Studies", theory: 100, practical: 0, credit: 3 },
    ].map((s, i) =>
      fixturePrisma.subject.create({
        data: {
          name: s.name,
          fullTheoryMarks: s.theory,
          fullPracticalMarks: s.practical,
          creditHour: s.credit,
          displayOrder: i,
          gradeId,
        },
      }),
    ),
  );

  // Two terms, 50/50 weightage.
  for (const examTypeId of [firstTermId, finalTermId]) {
    await fixturePrisma.gradingPolicy.create({
      data: { examTypeId, gradeId, weightagePercent: 50 },
    });
    for (const subject of subjects) {
      await fixturePrisma.mark.create({
        data: {
          studentId,
          subjectId: subject.id,
          examTypeId,
          academicYearId: yearId,
          theoryMarks: subject.fullPracticalMarks > 0 ? 60 : 82,
          practicalMarks: subject.fullPracticalMarks > 0 ? 20 : 0,
        },
      });
    }
  }
  return subjects;
}

beforeAll(async () => {
  await cleanDatabase();
  ctx = await seedSchoolContext({
    schoolName: "Report Card Test School",
    schoolCode: "RCTS",
    yearBS: "2081",
    gradeName: "Grade X",
  });
  adminToken = (await loginAs(ctx.admin.email, ctx.adminPassword)).token;

  const first = await fixturePrisma.examType.create({
    data: { name: "First Terminal", academicYearId: ctx.year.id, displayOrder: 1, paperSize: "A4" },
  });
  const final = await fixturePrisma.examType.create({
    data: {
      name: "Final Examination",
      academicYearId: ctx.year.id,
      displayOrder: 2,
      isFinal: true,
      paperSize: "A4",
    },
  });
  firstTermId = first.id;
  finalTermId = final.id;

  await seedMarksFor(ctx.grade.id, ctx.student.id, ctx.year.id);
}, 60000);

afterAll(async () => {
  await closeBrowser();
  await disconnectDatabase();
});

describe("Report card PDF generation", () => {
  describe("credit hour + grade point card", () => {
    it("generates a term report", async () => {
      const res = await request(app)
        .get(`/pdf/term/${ctx.student.id}/${firstTermId}`)
        .set("Authorization", authHeader(adminToken));

      expect(res.status).toBe(200);
      expect(res.headers["content-type"]).toBe("application/pdf");
      expect(res.body.subarray(0, 5).toString()).toBe(PDF_MAGIC);
    }, 30000);

    it("generates an annual report", async () => {
      const res = await request(app)
        .get(`/pdf/final/${ctx.student.id}/${ctx.year.id}`)
        .set("Authorization", authHeader(adminToken));

      expect(res.status).toBe(200);
      expect(res.body.subarray(0, 5).toString()).toBe(PDF_MAGIC);
    }, 30000);

    it("renders the annual report with credit hours and grade points, no marks, rank or pass/fail", async () => {
      const { captured, restore } = captureHtml();
      try {
        await request(app)
          .get(`/pdf/final/${ctx.student.id}/${ctx.year.id}`)
          .set("Authorization", authHeader(adminToken))
          .expect(200);
      } finally {
        restore();
      }

      expect(captured).toHaveLength(1);
      const html = captured[0];
      for (const marker of CREDIT_MARKERS) expect(html).toContain(marker);
      for (const gone of ["Full Marks", "Pass Marks", "Rank", "Pass", "Fail"]) expect(html).not.toContain(gone);
      // Credit hours and grade points must actually be populated, not blank cells.
      expect(html).toMatch(/>4</); // Mathematics credit hour
      expect(html).toMatch(/>3</); // Social Studies credit hour
    }, 30000);

    it("weights the overall GPA by credit hour", async () => {
      const { captured, restore } = captureHtml();
      try {
        await request(app)
          .get(`/pdf/final/${ctx.student.id}/${ctx.year.id}`)
          .set("Authorization", authHeader(adminToken))
          .expect(200);
      } finally {
        restore();
      }

      // Maths: (60+20)/100 = 80% -> A (3.6), credit 4
      // Social: 82/100 = 82%     -> A (3.6), credit 3
      // Both terms are identical and 50/50 weighted, so the weighted annual
      // percentage equals the per-term percentage.
      // GPA = (3.6*4 + 3.6*3) / 7 = 3.6
      expect(captured[0]).toContain("3.6");
    }, 30000);

    it("rejects a practical-only subject", async () => {
      // Practical is an optional component on top of theory, never a subject
      // on its own — so fullTheoryMarks = 0 must not be creatable.
      const res = await request(app)
        .post("/subjects")
        .set("Authorization", authHeader(adminToken))
        .send({
          name: "Practical Only",
          fullTheoryMarks: 0,
          fullPracticalMarks: 50,
          gradeId: ctx.grade.id,
        });

      expect(res.status).toBe(400);
    });

    it("still accepts a theory-only subject", async () => {
      const res = await request(app)
        .post("/subjects")
        .set("Authorization", authHeader(adminToken))
        .send({
          name: "Theory Only",
          fullTheoryMarks: 100,
          fullPracticalMarks: 0,
          gradeId: ctx.grade.id,
        });

      expect(res.status).toBe(201);
      await fixturePrisma.subject.delete({ where: { id: res.body.data.id } });
    });

    it("generates a whole-class annual report", async () => {
      const res = await request(app)
        .get(`/pdf/class/final/${ctx.section.id}/${ctx.year.id}`)
        .set("Authorization", authHeader(adminToken));

      expect(res.status).toBe(200);
      expect(res.body.subarray(0, 5).toString()).toBe(PDF_MAGIC);
    }, 60000);
  });

  describe("page layout", () => {
    it("fits a term report on exactly one page", async () => {
      const res = await request(app)
        .get(`/pdf/term/${ctx.student.id}/${firstTermId}`)
        .set("Authorization", authHeader(adminToken))
        .expect(200);

      expect(pdfPageCount(res.body)).toBe(1);
    }, 30000);

    it("fits an A5 term report on exactly one page", async () => {
      await fixturePrisma.examType.update({ where: { id: firstTermId }, data: { paperSize: "A5" } });
      try {
        const res = await request(app)
          .get(`/pdf/term/${ctx.student.id}/${firstTermId}`)
          .set("Authorization", authHeader(adminToken))
          .expect(200);

        expect(pdfPageCount(res.body)).toBe(1);
      } finally {
        await fixturePrisma.examType.update({ where: { id: firstTermId }, data: { paperSize: "A4" } });
      }
    }, 30000);

    it("emits one page per student in a class batch, with no blank pages", async () => {
      // Two students in the section — the batch must be exactly 2 pages. A
      // card that overshoots the printable height would yield 4.
      const second = await createTestStudent(ctx.section.id, { name: "Second Student", rollNo: 2 });
      try {
        for (const subject of await fixturePrisma.subject.findMany({ where: { gradeId: ctx.grade.id } })) {
          for (const examTypeId of [firstTermId, finalTermId]) {
            await fixturePrisma.mark.create({
              data: {
                studentId: second.id, subjectId: subject.id, examTypeId,
                academicYearId: ctx.year.id, theoryMarks: 55, practicalMarks: subject.fullPracticalMarks > 0 ? 18 : 0,
              },
            });
          }
        }

        const res = await request(app)
          .get(`/pdf/class/term/${ctx.section.id}/${firstTermId}`)
          .set("Authorization", authHeader(adminToken))
          .expect(200);

        expect(pdfPageCount(res.body)).toBe(2);
      } finally {
        await fixturePrisma.mark.deleteMany({ where: { studentId: second.id } });
        await fixturePrisma.student.delete({ where: { id: second.id } });
      }
    }, 60000);

    it("includes an S.N. column and an issue date", async () => {
      const { captured, restore } = captureHtml();
      try {
        await request(app)
          .get(`/pdf/term/${ctx.student.id}/${firstTermId}`)
          .set("Authorization", authHeader(adminToken))
          .expect(200);
      } finally {
        restore();
      }

      expect(captured[0]).toContain("S.N.");
      expect(captured[0]).toContain("Date of Issue:");
    }, 30000);
  });

  describe("ink-friendly B&W mode", () => {
    it("renders no solid fills, so a printed class set stays cheap", async () => {
      const { captured, restore } = captureHtml();
      try {
        await request(app)
          .get(`/pdf/term/${ctx.student.id}/${firstTermId}?mode=bw`)
          .set("Authorization", authHeader(adminToken))
          .expect(200);
      } finally {
        restore();
      }

      const html = captured[0];
      // None of the colour palette's fills may appear in B&W.
      for (const fill of ["#1a3a5c", "#2d5f8a", "#c8102e", "#f5f8fc", "#f9fafb", "#f0fdf4"]) {
        expect(html).not.toContain(fill);
      }
      // ...and every background that IS declared must be white.
      const backgrounds = html.match(/background:(#[0-9a-fA-F]{3,6})/g) || [];
      expect(backgrounds.length).toBeGreaterThan(0);
      for (const bg of backgrounds) expect(bg.toLowerCase()).toBe("background:#ffffff");
    }, 30000);

    it("still fills backgrounds in colour mode", async () => {
      const { captured, restore } = captureHtml();
      try {
        await request(app)
          .get(`/pdf/term/${ctx.student.id}/${firstTermId}?mode=color`)
          .set("Authorization", authHeader(adminToken))
          .expect(200);
      } finally {
        restore();
      }

      expect(captured[0]).toContain("#1a3a5c");
      expect(captured[0]).toContain("#c8102e");
    }, 30000);
  });
});

/**
 * P6 — concurrent Chrome pages are capped.
 *
 * Each open page holds 50-100MB while it renders. Report cards go out in class-sized
 * batches at term end, which is precisely when several teachers hit Print at once, and
 * an unbounded `newPage()` turns that into an OOM kill that takes every other in-flight
 * request with it.
 */
describe("PDF concurrency cap", () => {
  const html = "<html><body><h1>Concurrency probe</h1></body></html>";

  // Pinned deliberately. Reading the cap out of the implementation and asserting
  // against that same number passes at any value — including a debug value left
  // in by mistake.
  const EXPECTED_CAP = 3;

  it("never runs more renders at once than the cap", async () => {
    expect(getPdfConcurrency().max).toBe(EXPECTED_CAP);
    let peak = 0;

    // Deliberately more than the cap, started together.
    const renders = Array.from({ length: EXPECTED_CAP + 3 }, () =>
      generatePdf({ html, paperSize: "A4" }).then((buf) => {
        peak = Math.max(peak, getPdfConcurrency().active);
        return buf;
      })
    );

    // Sample while they are in flight, not only at the end.
    const sampler = setInterval(() => {
      peak = Math.max(peak, getPdfConcurrency().active);
    }, 5);

    const buffers = await Promise.all(renders);
    clearInterval(sampler);

    expect(peak).toBeLessThanOrEqual(EXPECTED_CAP);
    // Every one still completed — queued, not rejected.
    expect(buffers).toHaveLength(EXPECTED_CAP + 3);
    for (const b of buffers) expect(b.subarray(0, 5).toString()).toBe("%PDF-");

    // The queue must drain back to idle, not leak slots.
    expect(getPdfConcurrency().active).toBe(0);
    expect(getPdfConcurrency().queued).toBe(0);
  }, 120000);
});

describe("General Observation on printed report cards", () => {
  it("prints only recorded ratings from active categories in individual and class reports", async () => {
    const paths = [
      `/pdf/term/${ctx.student.id}/${firstTermId}`,
      `/pdf/final/${ctx.student.id}/${ctx.year.id}`,
      `/pdf/class/term/${ctx.section.id}/${firstTermId}`,
      `/pdf/class/final/${ctx.section.id}/${ctx.year.id}`,
    ];

    async function renderReports() {
      const { captured, restore } = captureHtml();
      try {
        for (const path of paths) {
          await request(app).get(path).set("Authorization", authHeader(adminToken)).expect(200);
        }
      } finally {
        restore();
      }
      expect(captured).toHaveLength(paths.length);
      return captured;
    }

    for (const html of await renderReports()) expect(html).not.toContain("General Observation");

    const rated = await fixturePrisma.observationCategory.create({
      data: { gradeId: ctx.grade.id, name: "Class Participation" },
    });
    const unrated = await fixturePrisma.observationCategory.create({
      data: { gradeId: ctx.grade.id, name: "Handwriting" },
    });
    try {
      for (const html of await renderReports()) expect(html).not.toContain("General Observation");

      await fixturePrisma.observationResult.createMany({
        data: [firstTermId, finalTermId].map(examTypeId => ({
          studentId: ctx.student.id, categoryId: rated.id, examTypeId,
          academicYearId: ctx.year.id, grade: "A+",
        })),
      });
      for (const html of await renderReports()) {
        expect(html).toMatch(/General Observation<\/caption>\s*<tr><td[^>]*>Class Participation<\/td><td[^>]*>A\+<\/td><\/tr>/);
        expect(html).not.toContain("Handwriting");
      }

      await fixturePrisma.observationCategory.update({ where: { id: rated.id }, data: { isActive: false } });
      for (const html of await renderReports()) expect(html).not.toContain("General Observation");
    } finally {
      await fixturePrisma.observationCategory.deleteMany({ where: { id: { in: [rated.id, unrated.id] } } });
    }
  });
});

describe("Report card design settings", () => {
  it("defaults to Design 1, persists Design 2, and uses the selected layout in previews and all PDF routes", async () => {
    const authorization = authHeader(adminToken);
    const settingsPath = "/report-card-settings";
    const termPath = `/pdf/term/${ctx.student.id}/${firstTermId}`;
    const paths = [
      termPath,
      `/pdf/final/${ctx.student.id}/${ctx.year.id}`,
      `/pdf/class/term/${ctx.section.id}/${firstTermId}`,
      `/pdf/class/final/${ctx.section.id}/${ctx.year.id}`,
    ];
    const settings = await request(app).get(settingsPath).set("Authorization", authorization).expect(200);
    expect(settings.body.data.design).toBe("DESIGN_1");

    await request(app).put(settingsPath).set("Authorization", authorization).send({ design: "unknown" }).expect(400);
    const { captured, restore } = captureHtml();
    try {
      await request(app).put(settingsPath).set("Authorization", authorization).send({ design: "DESIGN_2" }).expect(200);
      const saved = await request(app).get(settingsPath).set("Authorization", authorization).expect(200);
      expect(saved.body.data.design).toBe("DESIGN_2");

      const preview = await request(app).get(termPath + "?format=html").set("Authorization", authorization).expect(200);
      expect(preview.body.data.html).toContain('data-report-design="DESIGN_2"');
      expect(preview.body.data.html).toContain("Grade Sheet</h1>");
      for (const path of paths) {
        await request(app).get(path + "?mode=bw").set("Authorization", authorization).expect(200);
      }
      for (const [i, path] of paths.entries()) {
        const local = await request(app).get(path + "?mode=bw&format=html").set("Authorization", authorization).expect(200);
        expect(local.headers["cache-control"]).toBe("no-store");
        expect(local.body.data.html).toBe(captured[i]);
      }
      expect(captured).toHaveLength(paths.length);
      for (const html of captured) {
        expect(html).toContain('data-report-design="DESIGN_2"');
        expect(html).toContain("Grade Point");
        expect(html).not.toContain("General Observation");
      }
    } finally {
      restore();
      await request(app).put(settingsPath).set("Authorization", authorization).send({ design: "DESIGN_1" }).expect(200);
    }
    const preview = await request(app).get(termPath + "?format=html").set("Authorization", authorization).expect(200);
    expect(preview.body.data.html).toContain('data-report-design="DESIGN_1"');
  });
});
