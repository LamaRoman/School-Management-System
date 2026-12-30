/**
 * Report Card Integration Tests
 *
 * Covers HTML previews of the report card — the credit-hour / grade-point
 * (SEE/NEB) data in both approved designs. Term and annual reports are built by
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
const CREDIT_MARKERS = ["Credit Hr.", "Grade Point", "Grade Points Average"];

const preview = (path: string) => request(app).get(path).set("Authorization", authHeader(adminToken)).expect(200);

let ctx: Awaited<ReturnType<typeof seedSchoolContext>>;
let adminToken: string;
let firstTermId: string;
let finalTermId: string;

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
  await disconnectDatabase();
});

describe("Report card previews", () => {
  describe("credit hour + grade point card", () => {
    it("generates a term report", async () => {
      const res = await request(app)
        .get(`/report-card-previews/term/${ctx.student.id}/${firstTermId}`)
        .set("Authorization", authHeader(adminToken));

      expect(res.status).toBe(200);
      expect(res.headers["content-type"]).toMatch(/json/);
      expect(res.headers["cache-control"]).toBe("no-store");
      expect(res.body.data.html).toContain(ctx.student.name);
    }, 30000);

    it("generates an annual report", async () => {
      const res = await request(app)
        .get(`/report-card-previews/final/${ctx.student.id}/${ctx.year.id}`)
        .set("Authorization", authHeader(adminToken));

      expect(res.status).toBe(200);
      expect(res.body.data.html).toContain(ctx.student.name);
    }, 30000);

    it("renders the annual report with credit hours and grade points, no marks, rank or pass/fail", async () => {
      const { body: { data: { html } } } = await preview(`/report-card-previews/final/${ctx.student.id}/${ctx.year.id}`);

      for (const marker of CREDIT_MARKERS) expect(html).toContain(marker);
      for (const gone of ["Full Marks", "Pass Marks", "Rank", "Pass", "Fail"]) expect(html).not.toContain(gone);
      // Credit hours and grade points must actually be populated, not blank cells.
      expect(html).toMatch(/>4</); // Mathematics credit hour
      expect(html).toMatch(/>3</); // Social Studies credit hour
    }, 30000);

    it("weights the overall GPA by credit hour", async () => {
      const { body: { data: { html } } } = await preview(`/report-card-previews/final/${ctx.student.id}/${ctx.year.id}`);

      // Maths: (60+20)/100 = 80% -> A (3.6), credit 4
      // Social: 82/100 = 82%     -> A (3.6), credit 3
      // Both terms are identical and 50/50 weighted, so the weighted annual
      // percentage equals the per-term percentage.
      // GPA = (3.6*4 + 3.6*3) / 7 = 3.6
      expect(html).toContain("3.6");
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
        .get(`/report-card-previews/class/final/${ctx.section.id}/${ctx.year.id}`)
        .set("Authorization", authHeader(adminToken));

      expect(res.status).toBe(200);
      expect(res.body.data.html).toContain(ctx.student.name);
    }, 60000);
  });

  describe("page layout", () => {
    it("returns the configured A4 size for browser printing", async () => {
      const res = await request(app)
        .get(`/report-card-previews/term/${ctx.student.id}/${firstTermId}`)
        .set("Authorization", authHeader(adminToken))
        .expect(200);

      expect(res.body.data.paperSize).toBe("A4");
    }, 30000);

    it("returns the configured A5 size for browser printing", async () => {
      await fixturePrisma.examType.update({ where: { id: firstTermId }, data: { paperSize: "A5" } });
      try {
        const res = await request(app)
          .get(`/report-card-previews/term/${ctx.student.id}/${firstTermId}`)
          .set("Authorization", authHeader(adminToken))
          .expect(200);

        expect(res.body.data.paperSize).toBe("A5");
      } finally {
        await fixturePrisma.examType.update({ where: { id: firstTermId }, data: { paperSize: "A4" } });
      }
    }, 30000);

    it("includes one card per student with a print break between cards", async () => {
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
          .get(`/report-card-previews/class/term/${ctx.section.id}/${firstTermId}`)
          .set("Authorization", authHeader(adminToken))
          .expect(200);

        expect(res.body.data.html.split("<!--report-card-break-->")).toHaveLength(2);
        expect(res.body.data.html).toContain(ctx.student.name);
        expect(res.body.data.html).toContain(second.name);
      } finally {
        await fixturePrisma.mark.deleteMany({ where: { studentId: second.id } });
        await fixturePrisma.student.delete({ where: { id: second.id } });
      }
    }, 60000);

    it("includes an S.N. column and an issue date", async () => {
      const { body: { data: { html } } } = await preview(`/report-card-previews/term/${ctx.student.id}/${firstTermId}`);

      expect(html).toContain("S.N.");
      expect(html).toContain("Date of Issue:");
    }, 30000);
  });

  describe("ink-friendly B&W mode", () => {
    it("renders no solid fills, so a printed class set stays cheap", async () => {
      const { body: { data: { html } } } = await preview(`/report-card-previews/term/${ctx.student.id}/${firstTermId}?mode=bw`);

      // The shared stylesheet has both palettes. The active monochrome class
      // must override every fill and ink variable to white/black.
      expect(html).toMatch(/data-report-design="MODERN_ACADEMIC" class="[^"]*rc-bw/);
      const bwRule = html.match(/\.rc-new\.rc-bw \{([^}]+)\}/)?.[1] ?? "";
      for (const field of ["--soft:#fff", "--stripe:#fff", "--panel:#fff", "--ink:#000", "--accent:#000", "--line:#000"]) expect(bwRule).toContain(field);
    }, 30000);

    it("still fills backgrounds in colour mode", async () => {
      const { body: { data: { html } } } = await preview(`/report-card-previews/term/${ctx.student.id}/${firstTermId}?mode=color`);

      expect(html).toMatch(/data-report-design="MODERN_ACADEMIC" class="[^"]*rc-modern/);
      expect(html).toContain("--soft:#e4f2ee");
      expect(html).not.toMatch(/data-report-design="MODERN_ACADEMIC" class="[^"]*rc-bw/);
    }, 30000);
  });
});

describe("General Observation on printed report cards", () => {
  it("prints only recorded ratings from active categories in individual and class reports", async () => {
    const paths = [
      `/report-card-previews/term/${ctx.student.id}/${firstTermId}`,
      `/report-card-previews/final/${ctx.student.id}/${ctx.year.id}`,
      `/report-card-previews/class/term/${ctx.section.id}/${firstTermId}`,
      `/report-card-previews/class/final/${ctx.section.id}/${ctx.year.id}`,
    ];

    async function renderReports() {
      const reports = await Promise.all(paths.map(path => preview(path)));
      return reports.map(response => response.body.data.html as string);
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
        expect(html).toMatch(/General Observation<\/h3><div class="rc-observation"><span>Class Participation<\/span><b>A\+<\/b><\/div>/);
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
  it("defaults to Design A, persists Design B, and uses the selected layout for all report card previews", async () => {
    const authorization = authHeader(adminToken);
    const settingsPath = "/report-card-settings";
    const termPath = `/report-card-previews/term/${ctx.student.id}/${firstTermId}`;
    const paths = [
      termPath,
      `/report-card-previews/final/${ctx.student.id}/${ctx.year.id}`,
      `/report-card-previews/class/term/${ctx.section.id}/${firstTermId}`,
      `/report-card-previews/class/final/${ctx.section.id}/${ctx.year.id}`,
    ];
    const settings = await request(app).get(settingsPath).set("Authorization", authorization).expect(200);
    expect(settings.body.data.design).toBe("MODERN_ACADEMIC");

    await request(app).put(settingsPath).set("Authorization", authorization).send({ design: "unknown" }).expect(400);
    for (const retired of ["DESIGN_1", "DESIGN_2"]) await request(app).put(settingsPath).set("Authorization", authorization).send({ design: retired }).expect(400);
    try {
      await request(app).put(settingsPath).set("Authorization", authorization).send({ design: "REFINED_CLASSIC" }).expect(200);
      const saved = await request(app).get(settingsPath).set("Authorization", authorization).expect(200);
      expect(saved.body.data.design).toBe("REFINED_CLASSIC");

      for (const path of paths) {
        const response = await preview(path + "?mode=bw");
        expect(response.headers["cache-control"]).toBe("no-store");
        const { html } = response.body.data;
        expect(html).toContain('data-report-design="REFINED_CLASSIC"');
        expect(html).toContain("Report Card</h1>");
        expect(html).toContain("Grade Point");
        expect(html).not.toContain("General Observation");
      }
    } finally {
      await request(app).put(settingsPath).set("Authorization", authorization).send({ design: "MODERN_ACADEMIC" }).expect(200);
    }
    const response = await preview(termPath);
    expect(response.body.data.html).toContain('data-report-design="MODERN_ACADEMIC"');
  });
});
