import { env } from "./config/env";
import "express-async-errors";
import express from "express";
import compression from "compression";
import cors from "cors";
import cookieParser from "cookie-parser";
import prisma from "./utils/prisma";
import { errorHandler } from "./errors/errorHandler";
import requestLogger from "./middleware/requestLogger";
import helmet from "helmet";
import { apiLimiter, loginLimiter, publicLimiter } from "./middleware/rateLimit";
import reportCardPreviewRoutes from "./modules/reportCardPreview/reportCardPreview.routes";

// Routes
import inventoryRoutes from "./modules/inventory/inventory.routes";
import accountingRoutes from "./modules/accounting/accounting.routes";
import accountantReportRoutes from "./modules/accounting/accountantReports/accountantReport.routes";
import admissionRoutes from "./modules/academics/admissions/admission.routes";
import noticeRoutes from "./modules/communications/notices/notice.routes";
import seatingRoutes from "./modules/exams/seating/seating.routes";
import promotionRoutes from "./modules/academics/promotions/promotion.routes";
import reportCardSettingsRoutes from "./modules/exams/reportCards/reportCardSettings.routes";
import gradeSheetRoutes from "./modules/exams/gradeSheets/gradeSheet.routes";
import dailyAttendanceRoutes from "./modules/attendance/dailyAttendance.routes";
import teacherAssignmentRoutes from "./modules/users/teacherAssignments/teacherAssignment.routes";
import authRoutes from "./modules/auth/auth.routes";
import schoolRoutes from "./modules/schools/school.routes";
import academicYearRoutes from "./modules/academics/academicYears/academicYear.routes";
import gradeRoutes from "./modules/academics/grades/grade.routes";
import sectionRoutes from "./modules/academics/sections/section.routes";
import subjectRoutes from "./modules/academics/subjects/subject.routes";
import examTypeRoutes from "./modules/exams/examTypes/examType.routes";
import gradingPolicyRoutes from "./modules/exams/grading/gradingPolicy.routes";
import studentRoutes from "./modules/users/students/student.routes";
import markRoutes from "./modules/exams/marks/mark.routes";
import reportRoutes from "./modules/report/report.routes";
import teacherRoutes from "./modules/users/teachers/teacher.routes";
import analyticsRoutes from "./modules/analytics/analytics.routes";
import examRoutineRoutes from "./modules/exams/routines/examRoutine.routes";
import resultStatusRoutes from "./modules/exams/results/resultStatus.routes";
import observationRoutes from "./modules/observation/observation.routes";
import feeRoutes from "./modules/fees/fee.routes";
import homeworkRoutes from "./modules/homework/homework.routes";
import staffRoutes from "./modules/users/staff/staff.routes";
import superAdminRoutes from "./modules/schools/superAdmin.routes";
import calendarRoutes from "./modules/calendar/calendar.routes";
import masterCalendarRoutes from "./modules/calendar/masterCalendar.routes";
import galleryRoutes from "./modules/communications/galleries/gallery.routes";
import publicGalleryRoutes from "./modules/communications/galleries/publicGallery.routes";
import publicCalendarRoutes from "./modules/calendar/publicCalendar.routes";
import announcementRoutes from "./modules/communications/announcements/announcement.routes";
import publicAnnouncementRoutes from "./modules/communications/announcements/publicAnnouncement.routes";
import { isAllowedPublicOrigin } from "./modules/communications/website/publicOrigins.service";

import parentPortalRoutes from "./modules/parentPortal/parentPortal.routes";

const app = express();
app.set("trust proxy", 1);

// gzip/brotli every compressible response. The big JSON payloads here —
// rosters, grade sheets, fee overviews — are highly repetitive and compress
// to roughly a fifth of their size, which cuts both load time on a slow
// mobile connection and Railway egress cost. Responses under 1KB are skipped
// by the default threshold, and already-compressed types (PDFs, images) are
// skipped by the default filter, so the report card path is unaffected.
app.use(compression());

// ─── Security middleware ──────────────────────────────────
app.use(helmet());
// maxAge lets the browser cache the CORS preflight instead of re-asking before
// every request. In production the frontend and API are on different
// subdomains, so without this each call that needs a preflight pays an extra
// round trip. Browsers clamp this to their own ceiling (Chrome 2h, Firefox 24h).
app.use(cors({
  origin: env.FRONTEND_URL,
  credentials: true,
  maxAge: 86400,
}));
app.use(express.json({ limit: "5mb" }));
app.use(cookieParser());
if (env.NODE_ENV !== "test") {
  app.use(requestLogger);
}

// Public, read-only routes (e.g. a school's website fetching its gallery) are
// called from an origin outside the SMS frontend, so they get their own
// narrower, per-school CORS allowlist (each school's own registered
// websiteUrl) instead of loosening the app-wide origin above.
app.use(
  "/public",
  cors({
    origin: async (requestOrigin, callback) => {
      try {
        callback(null, await isAllowedPublicOrigin(requestOrigin));
      } catch (err) {
        callback(err as Error);
      }
    },
    credentials: false,
  })
);

// These routes run without access-token authentication, so they use IP limits.
app.use("/auth/login", loginLimiter);
app.use("/public", publicLimiter);
app.use(["/auth/refresh", "/health"], apiLimiter);

// Health check.
//
// This has to actually touch Postgres. Returning a bare "ok" meant the process
// could be up while the database was unreachable, and the check would still
// pass — so Railway kept routing traffic to an instance that could not serve a
// single request. `SELECT 1` is the cheapest query that proves the connection
// pool can hand out a working connection.
//
// Failing returns 503 rather than throwing, so this reports "unhealthy" instead
// of being swallowed by the error handler and coming back as a generic 500.
app.get("/health", async (_req, res) => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    res.json({ status: "ok", database: "ok", timestamp: new Date().toISOString() });
  } catch {
    // Deliberately not surfacing the driver error — it can contain the
    // connection string, and this endpoint is unauthenticated.
    res.status(503).json({ status: "error", database: "unreachable", timestamp: new Date().toISOString() });
  }
});

// Routes
app.use("/parent-portal", parentPortalRoutes);
app.use("/accountant-reports", accountantReportRoutes);
app.use("/accounting", accountingRoutes);
app.use("/inventory", inventoryRoutes);
app.use("/notices", noticeRoutes);
app.use("/fees", feeRoutes);
app.use("/seating", seatingRoutes);
app.use("/report-card-settings", reportCardSettingsRoutes);
app.use("/auth", authRoutes);
app.use("/school", schoolRoutes);
app.use("/academic-years", academicYearRoutes);
app.use("/grades", gradeRoutes);
app.use("/sections", sectionRoutes);
app.use("/subjects", subjectRoutes);
app.use("/exam-types", examTypeRoutes);
app.use("/grading-policy", gradingPolicyRoutes);
app.use("/students", studentRoutes);
app.use("/marks", markRoutes);
app.use("/reports", reportRoutes);
app.use("/teacher-assignments", teacherAssignmentRoutes);
app.use("/teachers", teacherRoutes);
app.use("/daily-attendance", dailyAttendanceRoutes);
app.use("/grade-sheet", gradeSheetRoutes);
app.use("/analytics", analyticsRoutes);
app.use("/report-card-previews", reportCardPreviewRoutes);
app.use("/observations", observationRoutes);
app.use("/promotion", promotionRoutes);
app.use("/exam-routine", examRoutineRoutes);
app.use("/result-status", resultStatusRoutes);
app.use("/homework", homeworkRoutes);
app.use("/admissions", admissionRoutes);
app.use("/staff", staffRoutes);
app.use("/super-admin", superAdminRoutes);
app.use("/calendar-events", calendarRoutes);
app.use("/master-calendar", masterCalendarRoutes);
app.use("/gallery", galleryRoutes);
app.use("/announcements", announcementRoutes);
app.use("/public/gallery", publicGalleryRoutes);
app.use("/public/calendar", publicCalendarRoutes);
app.use("/public/announcements", publicAnnouncementRoutes);
// Error handler (must be last)
app.use(errorHandler);

export default app;
