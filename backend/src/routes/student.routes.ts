import { Router } from "express";
import { z } from "zod";
import NepaliDate from "nepali-date-converter";
import prisma from "../utils/prisma";
import { authenticate, authorize, invalidateUserCache, getSchoolId } from "../middleware/auth";
import { verifySection, verifyStudent, verifySubject } from "../utils/schoolScope";
import { AppError } from "../middleware/errorHandler";
import { Prisma } from "@prisma/client";
import { lockBooks } from "../services/accounting.service";
import logger from "../utils/logger";
import { isBase64DataUri, uploadStudentPhoto, deleteStudentPhoto } from "../services/upload.service";

const router = Router();

const studentSchema = z.object({
  name: z.string().min(1),
  nameNp: z.string().optional(),
  dateOfBirth: z.string().optional(),
  rollNo: z.number().int().optional().nullable(),
  symbolNumber: z.string().optional(),
  gender: z.string().optional(),
  fatherName: z.string().optional(),
  motherName: z.string().optional(),
  guardianName: z.string().optional(),
  guardianPhone: z.string().optional(),
  address: z.string().optional(),
  // S8 — the 500KB check existed only in the browser
  // (`admin/students/page.tsx`), so the effective server-side cap was
  // `express.json({ limit: "5mb" })` and a crafted request could store a ~5MB
  // string per student. Base64 inflates by ~33%, so this ceiling corresponds to
  // roughly the same 500KB image the UI allows, with headroom for the data-URI
  // prefix and encoder differences.
  //
  // A ceiling on the column, not a replacement for **P1b** — photos belong in
  // object storage via `upload.service.ts`, and this only stops the worst case
  // until they get there.
  photo: z.string().max(700_000, "Photo is too large — please use an image under 500KB").optional(),
  sectionId: z.string().min(1),
  isActive: z.boolean().default(true),
});

// ─── HELPERS ────────────────────────────────────────────

// User.teacherId -> Teacher.id (User has teacherId field)
async function getTeacherId(userId: string): Promise<string | null> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { teacherId: true },
  });
  return user?.teacherId || null;
}

// TeacherAssignment has isClassTeacher: Boolean
async function isClassTeacherOf(teacherId: string, sectionId: string): Promise<boolean> {
  const assignment = await prisma.teacherAssignment.findFirst({
    where: {
      teacherId,
      sectionId,
      isClassTeacher: true,
    },
  });
  return !!assignment;
}

async function authorizeForSection(user: any, sectionId: string): Promise<void> {
  if (user.role === "ADMIN") return;

  if (user.role === "TEACHER") {
    const teacherId = await getTeacherId(user.userId);
    if (!teacherId) throw new AppError("Teacher record not found for this user", 403);
    const authorized = await isClassTeacherOf(teacherId, sectionId);
    if (!authorized) throw new AppError("You can only manage students in your assigned section", 403);
    return;
  }

  throw new AppError("Not authorized", 403);
}

/** Check if a teacher has ANY assignment (class teacher or subject) for a given section. */
async function isTeacherOfSection(teacherId: string, sectionId: string): Promise<boolean> {
  const assignment = await prisma.teacherAssignment.findFirst({
    where: { teacherId, sectionId },
  });
  return !!assignment;
}

/** Authorize read access to a specific student record based on role. */
async function authorizeStudentRead(userId: string, role: string, studentId: string, studentSectionId: string): Promise<void> {
  // Admin and accountant can see everything
  if (role === "ADMIN" || role === "ACCOUNTANT") return;

  // Teachers can see students in sections they're assigned to
  if (role === "TEACHER") {
    const teacherId = await getTeacherId(userId);
    if (!teacherId) throw new AppError("Teacher record not found", 403);
    const assigned = await isTeacherOfSection(teacherId, studentSectionId);
    if (!assigned) throw new AppError("You can only view students in your assigned sections", 403);
    return;
  }

  // Parents can only see linked children
  if (role === "PARENT") {
    const link = await prisma.parentStudent.findFirst({ where: { parentId: userId, studentId } });
    if (!link) throw new AppError("You can only view your linked children", 403);
    return;
  }

  throw new AppError("Not authorized", 403);
}

// ─── ROUTES ─────────────────────────────────────────────

// GET /api/students?sectionId=xxx&gradeId=xxx
// Admin/Accountant: all students. Teacher: only their assigned sections. Student/Parent: denied (use /me or /my-children).
router.get("/", authenticate, async (req, res) => {
  const user = req.user!;
  const schoolId = getSchoolId(req);
  const { sectionId, gradeId, search, subjectId, page, limit } = req.query;
  const pageNum = Math.max(1, parseInt(String(page || "1"), 10) || 1);
  const pageSize = Math.min(1000, Math.max(1, parseInt(String(limit || "1000"), 10) || 1000));
  // ?status=deactivated lists deactivated students instead (admin only) — the only way
  // to find one again to reactivate or permanently delete.
  const deactivated = req.query.status === "deactivated";
  if (deactivated && user.role !== "ADMIN") throw new AppError("Only an admin can list deactivated students", 403);
  const where: any = { isActive: !deactivated, section: { grade: { academicYear: { schoolId } } } };
  if (search) where.name = { contains: String(search), mode: "insensitive" };
  if (sectionId) {
    await verifySection(String(sectionId), schoolId);
    where.sectionId = String(sectionId);
  }
  if (gradeId) where.section = { ...where.section, gradeId: String(gradeId) };

  // `subjectId` narrows the roster to the students who actually take that subject.
  // Only meaningful for an optional one — everybody takes the compulsory subjects, so
  // for those this is a no-op rather than an error. Mark entry uses it so an elective's
  // screen lists only the students it can legitimately save marks for.
  if (subjectId) {
    await verifySubject(String(subjectId), schoolId);
    const subject = await prisma.subject.findUniqueOrThrow({
      where: { id: String(subjectId) },
      select: { isOptional: true },
    });
    if (subject.isOptional) {
      where.optionalSubjects = { some: { subjectId: String(subjectId) } };
    }
  }

  if (user.role === "PARENT") {
    throw new AppError("Use /parents/my-children instead", 403);
  }

  // Teachers can only list students in sections they're assigned to
  if (user.role === "TEACHER") {
    const teacherId = await getTeacherId(user.userId);
    if (!teacherId) return res.json({ data: [] });
    const assignments = await prisma.teacherAssignment.findMany({
      where: { teacherId },
      select: { sectionId: true },
    });
    const assignedSectionIds = assignments.map(a => a.sectionId);
    // If a specific section is requested, verify teacher is assigned to it
    if (sectionId && !assignedSectionIds.includes(String(sectionId))) {
      throw new AppError("You can only view students in your assigned sections", 403);
    }
    // If no section filter, auto-restrict to assigned sections
    if (!sectionId) {
      where.sectionId = { in: assignedSectionIds };
    }
  }

  // `photo` is excluded from the list: new uploads go to S3 (small URL), but
  // existing rows may still hold base64 data URIs until the backfill runs.
  const [students, total] = await Promise.all([
    prisma.student.findMany({
      where,
      orderBy: { rollNo: "asc" },
      skip: (pageNum - 1) * pageSize,
      take: pageSize,
      select: {
        id: true,
        name: true,
        nameNp: true,
        dateOfBirth: true,
        rollNo: true,
        symbolNumber: true,
        gender: true,
        fatherName: true,
        motherName: true,
        guardianName: true,
        guardianPhone: true,
        address: true,
        sectionId: true,
        isActive: true,
        status: true,
        createdAt: true,
        updatedAt: true,
        section: { include: { grade: { select: { name: true } } } },
      },
    }),
    prisma.student.count({ where }),
  ]);
  res.json({ data: students, pagination: { page: pageNum, limit: pageSize, total, totalPages: Math.ceil(total / pageSize) } });
});

// GET /api/students/:id
router.get("/:id", authenticate, async (req, res) => {
  const schoolId = getSchoolId(req);
  await verifyStudent(req.params.id, schoolId);
  const student = await prisma.student.findUniqueOrThrow({
    where: { id: req.params.id },
    include: {
      section: { include: { grade: true } },
      marks: { include: { subject: true, examType: true } },
      attendances: true,
      results: true,
    },
  });

  // Verify the requesting user has permission to view this student
  await authorizeStudentRead(req.user!.userId, req.user!.role, student.id, student.sectionId);

  res.json({ data: student });
});

// GET /api/students/:id/optional-subjects
//
// Every optional subject offered by this student's grade, each flagged with whether
// this student takes it. Compulsory subjects are deliberately not listed — everyone
// in the grade takes those, so there is nothing to choose.
router.get("/:id/optional-subjects", authenticate, async (req, res) => {
  const schoolId = getSchoolId(req);
  await verifyStudent(req.params.id, schoolId);

  const student = await prisma.student.findUniqueOrThrow({
    where: { id: req.params.id },
    select: { id: true, sectionId: true, section: { select: { gradeId: true } } },
  });
  await authorizeStudentRead(req.user!.userId, req.user!.role, student.id, student.sectionId);

  const [offered, enrolled] = await Promise.all([
    prisma.subject.findMany({
      where: { gradeId: student.section.gradeId, isOptional: true },
      orderBy: { displayOrder: "asc" },
      select: { id: true, name: true, nameNp: true },
    }),
    prisma.studentOptionalSubject.findMany({
      where: { studentId: student.id },
      select: { subjectId: true },
    }),
  ]);

  const enrolledIds = new Set(enrolled.map((e) => e.subjectId));
  res.json({
    data: offered.map((s) => ({ ...s, isEnrolled: enrolledIds.has(s.id) })),
  });
});

// PUT /api/students/:id/optional-subjects — Admin only. Replaces the whole set.
router.put("/:id/optional-subjects", authenticate, authorize("ADMIN"), async (req, res) => {
  const schoolId = getSchoolId(req);
  await verifyStudent(req.params.id, schoolId);

  const schema = z.object({ subjectIds: z.array(z.string().min(1)).max(50) });
  const { subjectIds } = schema.parse(req.body);

  const student = await prisma.student.findUniqueOrThrow({
    where: { id: req.params.id },
    select: { id: true, section: { select: { gradeId: true } } },
  });

  // Every submitted subject must be an optional subject of THIS student's grade.
  // Without this an admin could enrol a student in another grade's — or another
  // school's — subject, the same class of unverified-FK hole S1-S4 covered.
  if (subjectIds.length > 0) {
    const valid = await prisma.subject.count({
      where: {
        id: { in: subjectIds },
        gradeId: student.section.gradeId,
        isOptional: true,
      },
    });
    if (valid !== new Set(subjectIds).size) {
      throw new AppError("One or more subjects are not optional subjects of this student's grade");
    }
  }

  // Replace wholesale inside a transaction — a partial write would leave the student
  // enrolled in some electives and not others with no way to tell which.
  await prisma.$transaction([
    prisma.studentOptionalSubject.deleteMany({ where: { studentId: student.id } }),
    prisma.studentOptionalSubject.createMany({
      data: subjectIds.map((subjectId) => ({ studentId: student.id, subjectId })),
      skipDuplicates: true,
    }),
  ]);

  res.json({ data: { studentId: student.id, subjectIds } });
});

// POST /api/students — Admin only. Creates a student and an admission record.
router.post("/", authenticate, authorize("ADMIN"), async (req, res) => {
  const schoolId = getSchoolId(req);
  const data = studentSchema.parse(req.body);
  await verifySection(data.sectionId, schoolId);

  // Resolve section → grade → academic year for the admission record
  const section = await prisma.section.findUniqueOrThrow({
    where: { id: data.sectionId },
    include: { grade: { include: { academicYear: true } } },
  });

  const photoInput = data.photo;
  const createData: Prisma.StudentCreateInput = {
    name: data.name,
    nameNp: data.nameNp,
    dateOfBirth: data.dateOfBirth,
    rollNo: data.rollNo,
    symbolNumber: data.symbolNumber,
    gender: data.gender,
    fatherName: data.fatherName,
    motherName: data.motherName,
    guardianName: data.guardianName,
    guardianPhone: data.guardianPhone,
    address: data.address,
    isActive: data.isActive,
    section: { connect: { id: data.sectionId } },
  };
  let student = await prisma.student.create({ data: createData });

  if (photoInput && isBase64DataUri(photoInput)) {
    const result = await uploadStudentPhoto(photoInput, schoolId, student.id);
    student = await prisma.student.update({
      where: { id: student.id },
      data: { photo: result.url },
    });
  }

  // Auto-create admission record so there is always a paper trail
  try {
    const todayBS = new NepaliDate().format("YYYY/MM/DD");
    await prisma.admission.create({
      data: {
        studentName: student.name,
        studentNameNp: student.nameNp || null,
        dateOfBirth: student.dateOfBirth || null,
        gender: student.gender || null,
        fatherName: student.fatherName || null,
        motherName: student.motherName || null,
        guardianName: student.guardianName || null,
        guardianPhone: student.guardianPhone || null,
        address: student.address || null,
        applyingForGradeId: section.grade.id,
        academicYearId: section.grade.academicYearId,
        status: "ENROLLED",
        appliedDate: todayBS,
        reviewedById: req.user!.userId,
        reviewedDate: todayBS,
        remarks: "Added directly by admin",
      },
    });
  } catch (err) {
    logger.error({ err }, "Failed to auto-create admission record");
  }

  res.status(201).json({ data: student });
});

// POST /api/students/bulk — create multiple students
router.post("/bulk", authenticate, authorize("ADMIN"), async (req, res) => {
  const schoolId = getSchoolId(req);
  const schema = z.object({
    sectionId: z.string().min(1),
    students: z.array(studentSchema.omit({ sectionId: true })),
  });
  const { sectionId, students } = schema.parse(req.body);
  await verifySection(sectionId, schoolId);
  const user = req.user!;

  await authorizeForSection(user, sectionId);

  const created = await prisma.$transaction(
    async (tx) => {
      const rows = [];
      for (const s of students) {
        const newStudent = await tx.student.create({ data: {
          name: s.name,
          nameNp: s.nameNp,
          dateOfBirth: s.dateOfBirth,
          rollNo: s.rollNo,
          symbolNumber: s.symbolNumber,
          gender: s.gender,
          fatherName: s.fatherName,
          motherName: s.motherName,
          guardianName: s.guardianName,
          guardianPhone: s.guardianPhone,
          address: s.address,
          photo: s.photo,
          isActive: s.isActive ?? true,
          section: { connect: { id: sectionId } },
        } as Prisma.StudentCreateInput });

        rows.push(newStudent);
      }
      return rows;
    },
    // A large import is many round trips; the 5s default is not enough.
    { timeout: 30_000, maxWait: 10_000 }
  );

  res.status(201).json({ data: created });
});

// PUT /api/students/:id
router.put("/:id", authenticate, async (req, res) => {
  const schoolId = getSchoolId(req);
  await verifyStudent(req.params.id, schoolId);
  const data = studentSchema.partial().parse(req.body);
  const user = req.user!;

  const student = await prisma.student.findUniqueOrThrow({
    where: { id: req.params.id },
  });

  await authorizeForSection(user, student.sectionId);

  if (user.role === "TEACHER") {
    delete data.sectionId;
  }

  if (data.photo && isBase64DataUri(data.photo)) {
    const result = await uploadStudentPhoto(data.photo, schoolId, req.params.id);
    if (student.photo) await deleteStudentPhoto(student.photo);
    data.photo = result.url;
  } else if (data.photo === "") {
    if (student.photo) await deleteStudentPhoto(student.photo);
    data.photo = null as any;
  }

  const updated = await prisma.student.update({ where: { id: req.params.id }, data });
  res.json({ data: updated });
});

// POST /api/students/assign-rolls
router.post("/assign-rolls", authenticate, async (req, res) => {
  const schoolId = getSchoolId(req);
  const schema = z.object({
    sectionId: z.string().min(1),
    assignments: z.array(z.object({
      studentId: z.string().min(1),
      rollNo: z.number().int().min(1),
    })),
  });

  const { sectionId, assignments } = schema.parse(req.body);
  await verifySection(sectionId, schoolId);
  const user = req.user!;

  await authorizeForSection(user, sectionId);

  const studentIds = assignments.map((a) => a.studentId);
  const studentsInSection = await prisma.student.findMany({
    where: { id: { in: studentIds }, sectionId },
    select: { id: true },
  });
  if (studentsInSection.length !== studentIds.length) {
    throw new AppError("Some students do not belong to this section");
  }

  // Two students given the same number in the form: name them, not just "duplicate".
  const byRoll = new Map<number, string[]>();
  for (const a of assignments) byRoll.set(a.rollNo, [...(byRoll.get(a.rollNo) ?? []), a.studentId]);
  const repeated = [...byRoll.entries()].filter(([, ids]) => ids.length > 1);
  if (repeated.length > 0) {
    const names = new Map(
      (await prisma.student.findMany({ where: { id: { in: repeated.flatMap(([, ids]) => ids) } }, select: { id: true, name: true } }))
        .map((st) => [st.id, st.name])
    );
    const [roll, ids] = repeated[0];
    throw new AppError(`Roll ${roll} is given to more than one student: ${ids.map((id) => names.get(id)).join(", ")}`);
  }

  // A number can also be held by a student who is not in the form. An active one is a
  // real clash the teacher has to resolve; a deactivated one no longer needs a roll
  // number, so theirs is released.
  const holders = await prisma.student.findMany({
    where: { sectionId, id: { notIn: studentIds }, rollNo: { in: [...byRoll.keys()] } },
    select: { id: true, name: true, rollNo: true, isActive: true },
  });
  const activeHolder = holders.find((h) => h.isActive);
  if (activeHolder) {
    throw new AppError(`Roll ${activeHolder.rollNo} already belongs to ${activeHolder.name}, who is not in this list`);
  }

  // Each roll number is unique within a section, and the numbers are being reshuffled
  // among the same students (1↔2 and so on). Writing them one by one would collide
  // halfway through — that was the "a record with this data already exists" error. So:
  // clear them all first, then set the new ones, in one transaction.
  await prisma.$transaction([
    prisma.student.updateMany({
      where: { id: { in: [...studentIds, ...holders.map((h) => h.id)] } },
      data: { rollNo: null },
    }),
    ...assignments.map((a) =>
      prisma.student.update({ where: { id: a.studentId }, data: { rollNo: a.rollNo } })
    ),
  ]);

  res.json({ data: { message: `Roll numbers assigned to ${assignments.length} students` } });
});

// DELETE /api/students/:id (soft delete — admin only)
router.delete("/:id", authenticate, authorize("ADMIN"), async (req, res) => {
  const schoolId = getSchoolId(req);
  await verifyStudent(req.params.id, schoolId);
  await prisma.student.update({ where: { id: req.params.id }, data: { isActive: false } });
  res.json({ data: { message: "Student deactivated" } });
});

/** What an admin types to confirm a permanent delete (any letter case). */
const PERMANENT_DELETE_PHRASE = "delete permanently";

/**
 * Everything a permanent delete would erase, so the confirmation can say so with numbers
 * rather than in general terms.
 */
async function studentDeleteImpact(studentId: string) {
  const [marks, attendanceDays, payments, parents] = await Promise.all([
    prisma.mark.count({ where: { studentId } }),
    prisma.dailyAttendance.count({ where: { studentId } }),
    prisma.feePayment.aggregate({ where: { studentId }, _count: true, _sum: { amount: true } }),
    prisma.parentStudent.findMany({
      where: { studentId },
      select: { parentId: true, parent: { select: { _count: { select: { parentLinks: true } } } } },
    }),
  ]);
  return {
    marks,
    attendanceDays,
    feePayments: payments._count,
    feeAmount: payments._sum.amount ?? 0,
    // A parent whose only child in the school is this student loses their login too.
    parentLoginsRemoved: parents.filter((p) => p.parent._count.parentLinks <= 1).map((p) => p.parentId),
  };
}

// GET /api/students/:id/delete-impact — what a permanent delete would erase (admin only)
router.get("/:id/delete-impact", authenticate, authorize("ADMIN"), async (req, res) => {
  const schoolId = getSchoolId(req);
  await verifyStudent(req.params.id, schoolId);
  const impact = await studentDeleteImpact(req.params.id);
  res.json({ data: { ...impact, parentLoginsRemoved: impact.parentLoginsRemoved.length } });
});

// DELETE /api/students/:id/permanent { confirm: "delete permanently" } (admin only)
//
// Irreversible: the student and everything attached — marks, attendance, report-card
// snapshots and parent links — plus the student's login, and the
// login of any parent left with no children in the school. Only a deactivated student can
// be deleted, so it always takes two deliberate steps.
router.delete("/:id/permanent", authenticate, authorize("ADMIN"), async (req, res) => {
  const schoolId = getSchoolId(req);
  await verifyStudent(req.params.id, schoolId);
  const confirm = typeof req.body?.confirm === "string" ? req.body.confirm : "";
  if (confirm.trim().toLowerCase() !== PERMANENT_DELETE_PHRASE) {
    throw new AppError(`Type "${PERMANENT_DELETE_PHRASE}" to confirm`, 400);
  }

  const { student, removedUserIds } = await prisma.$transaction(async tx => {
    await lockBooks(tx, schoolId);
    const student = await tx.student.findFirstOrThrow({
      where: { id: req.params.id, section: { grade: { academicYear: { schoolId } } } },
      select: { id: true, name: true, isActive: true, photo: true },
    });
    if (student.isActive) throw new AppError("Deactivate the student first, then delete permanently", 400);
    if (await tx.feePayment.count({ where: { studentId: student.id } })) {
      throw new AppError("This student has fee history and must remain deactivated to preserve their receipts.", 409);
    }

    const [studentLogins, parentLinks] = await Promise.all([
      tx.user.findMany({ where: { studentId: student.id }, select: { id: true } }),
      tx.parentStudent.findMany({
        where: { studentId: student.id },
        select: { parentId: true, parent: { select: { _count: { select: { parentLinks: true } } } } },
      }),
    ]);
    const removedUserIds = [
      ...studentLogins.map(user => user.id),
      ...parentLinks.filter(link => link.parent._count.parentLinks <= 1).map(link => link.parentId),
    ];
    if (removedUserIds.length) await tx.user.deleteMany({ where: { id: { in: removedUserIds } } });
    await tx.student.delete({ where: { id: student.id } });
    return { student, removedUserIds };
  });

  for (const id of removedUserIds) invalidateUserCache(id);
  if (student.photo) await deleteStudentPhoto(student.photo).catch((err) => logger.warn({ err }, "Photo cleanup failed"));
  logger.info({ studentId: student.id, by: req.user!.userId }, "Student permanently deleted");

  res.json({ data: { message: `${student.name} permanently deleted` } });
});

export default router;
