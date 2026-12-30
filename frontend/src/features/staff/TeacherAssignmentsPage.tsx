"use client";
import { useRef, useState } from "react";
import useSWR from "swr";
import { api, getErrorMessage } from "@/lib/api";
import toast from "react-hot-toast";
import { Plus, Trash2, Clock, Shield, BookOpen, X } from "lucide-react";
import { useConfirm } from "@/components/ui/ConfirmDialog";
import { useGrades } from "@/hooks/useReferenceData";

interface Teacher { id: string; name: string; nameNp?: string; email?: string; phone?: string }
interface Subject { id: string; name: string }
interface Assignment {
    id: string;
    isClassTeacher: boolean;
    isTemporary: boolean;
    expiresAt?: string;
    teacher: { id: string; name: string; nameNp?: string; email?: string };
    section: { id: string; name: string; grade: { id: string; name: string } };
    subject?: { id: string; name: string } | null;
}

export default function TeacherAssignmentsPage() {
  const confirm = useConfirm();
    const { grades, loading: loadingGrades } = useGrades();
    const { data: teachersData } = useSWR<Teacher[]>("/teachers");
    const teachers = teachersData ?? [];
    const [selectedGrade, setSelectedGrade] = useState("");
    const [selectedSection, setSelectedSection] = useState("");
    const [showForm, setShowForm] = useState(false);
    const [submitting, setSubmitting] = useState(false);
    const submitLock = useRef(false);

    const [form, setForm] = useState({
        teacherId: "",
        sectionId: "",
        subjectIds: [] as string[],
        isClassTeacher: false,
        isTemporary: false,
        expiresAt: "",
    });

    const assignmentParams = selectedSection
        ? `?sectionId=${selectedSection}`
        : selectedGrade
            ? `?gradeId=${selectedGrade}`
            : "";
    const {
        data: assignmentsData,
        isLoading: loadingAssignments,
        mutate: fetchAssignments,
    } = useSWR<Assignment[]>(`/teacher-assignments${assignmentParams}`);
    const assignments = assignmentsData ?? [];
    const loading = loadingGrades || loadingAssignments;

    // A superseded subject list is not just a confusing dropdown: the form posts
    // whichever subjectId is picked from it, so a stale list is a route to a
    // cross-grade assignment — which then gates who may enter marks for what.
    // (The server refuses one since S4; this keeps it from being offered.)
    const formSectionId = form.sectionId || selectedSection;
    const subjectsGradeId = grades.find((g) => g.sections.some((s) => s.id === formSectionId))?.id || "";
    const { data: subjectsData, isLoading: loadingSubjects, error: subjectsError } = useSWR<Subject[]>(
        subjectsGradeId ? `/subjects?gradeId=${subjectsGradeId}` : null
    );
    const subjects = subjectsData ?? [];

    const currentGrade = grades.find((g) => g.id === selectedGrade);
    const sections = currentGrade?.sections || [];

    const handleSectionChange = (sectionId: string) => {
        setSelectedSection(sectionId);
        setForm(previous => ({ ...previous, sectionId, subjectIds: [] }));
    };

    const handleGradeChange = (gId: string) => {
        setSelectedGrade(gId);
        const g = grades.find((gr) => gr.id === gId);
        handleSectionChange(g?.sections?.[0]?.id || "");
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (submitLock.current) return;
        const selectedSubjects = form.subjectIds;
        if (!form.isClassTeacher && !selectedSubjects.length) return;
        if (selectedSubjects.length && (loadingSubjects || subjectsError || selectedSubjects.some(id => !subjects.some(s => s.id === id)))) {
            toast.error("Choose subjects from the selected section's grade.");
            return;
        }
        const combined = form.isClassTeacher && selectedSubjects.length > 0;
        const subjectOnly = !form.isClassTeacher;
        submitLock.current = true;
        setSubmitting(true);
        try {
            await api.post(combined ? "/teacher-assignments/class-with-subjects" : subjectOnly ? "/teacher-assignments/subjects" : "/teacher-assignments", {
                teacherId: form.teacherId,
                sectionId: formSectionId,
                subjectId: null,
                ...(combined || subjectOnly ? { subjectIds: selectedSubjects } : {}),
                isClassTeacher: form.isClassTeacher,
                isTemporary: form.isTemporary,
                expiresAt: form.isTemporary && form.expiresAt ? form.expiresAt : null,
            });
            toast.success(combined ? "Class teacher and subjects assigned" : form.isClassTeacher ? "Class teacher assigned" : "Subjects assigned");
            setSelectedGrade(subjectsGradeId);
            setSelectedSection(formSectionId);
            setShowForm(false);
            setForm({ teacherId: "", sectionId: "", subjectIds: [], isClassTeacher: false, isTemporary: false, expiresAt: "" });
            fetchAssignments();
        } catch (err) {
            toast.error(getErrorMessage(err));
        } finally {
            submitLock.current = false;
            setSubmitting(false);
        }
    };

    const handleDelete = async (id: string, isTemp: boolean, subjectAssignment?: Assignment) => {
        const detail = subjectAssignment ? `${subjectAssignment.teacher.name} · ${subjectAssignment.subject?.name ?? "Subject"} · ${subjectAssignment.section.grade.name} - ${subjectAssignment.section.name}` : null;
        const confirmed = await confirm({
            title: isTemp ? "Revoke temporary access" : "Remove assignment",
            message: detail ? `${detail}. Only this subject assignment will be removed.` : isTemp ? "This teacher's temporary access will be revoked." : "This teacher assignment will be removed.",
            confirmLabel: isTemp ? "Revoke" : "Remove", variant: "danger",
        });
        if (!confirmed) return;
        try {
            if (isTemp) {
                await api.post(`/teacher-assignments/${id}/revoke`, {});
            } else {
                await api.delete(`/teacher-assignments/${id}`);
            }
            toast.success("Removed");
            fetchAssignments();
        } catch (err) {
            toast.error(getErrorMessage(err));
        }
    };

    const classTeacherAssignments = assignments.filter((a) => a.isClassTeacher);
    // Group presentation only; every subject still has its original assignment ID,
    // expiry and access type. Names may be identical, so group by IDs, never labels.
    const subjectGroups = new Map<string, Assignment[]>();
    for (const assignment of assignments) {
        if (assignment.isClassTeacher) continue;
        const key = JSON.stringify([assignment.teacher.id, assignment.section.id]);
        const group = subjectGroups.get(key) ?? [];
        group.push(assignment);
        subjectGroups.set(key, group);
    }
    const groupedSubjects = [...subjectGroups.entries()].sort(([, a], [, b]) =>
        a[0].teacher.name.localeCompare(b[0].teacher.name) ||
        a[0].section.grade.name.localeCompare(b[0].section.grade.name, undefined, { numeric: true }) ||
        a[0].section.name.localeCompare(b[0].section.name, undefined, { numeric: true })
    );

    return (
        <div>
            <div className="flex items-center justify-between mb-6">
                <div>
                    <h1 className="text-2xl font-display font-bold text-primary">Teacher Assignments</h1>
                    <p className="text-sm text-gray-500 mt-1">Assign class teachers and subject teachers to sections</p>
                </div>
                <button onClick={() => setShowForm(!showForm)} disabled={submitting} className="btn-primary">
                    <Plus size={16} /> Assign Teacher
                </button>
            </div>

            {/* Grade + Section selector */}
            <div className="flex flex-wrap gap-2 mb-4">
                {grades.map((g) => (
                    <button key={g.id} onClick={() => handleGradeChange(g.id)} disabled={submitting}
                        className={`px-3 py-1.5 rounded-lg text-sm font-medium transition-all ${selectedGrade === g.id ? "bg-primary text-white" : "bg-white border border-gray-200 text-gray-600 hover:border-primary"}`}>
                        {g.name}
                    </button>
                ))}
            </div>
            {sections.length > 0 && (
                <div className="flex flex-wrap gap-2 mb-6">
                    {sections.map((sec) => (
                        <button key={sec.id} onClick={() => handleSectionChange(sec.id)} disabled={submitting}
                            className={`px-3 py-1 rounded-md text-xs font-medium transition-all ${selectedSection === sec.id ? "bg-accent text-white" : "bg-white border border-gray-200 text-gray-500 hover:border-accent"}`}>
                            Section {sec.name}
                        </button>
                    ))}
                </div>
            )}

            {/* Assignment Form */}
            {showForm && (
                <div className="card p-5 mb-6">
                    <div className="flex items-center justify-between mb-4">
                        <h3 className="font-semibold text-primary">Assign Teacher</h3>
                        <button onClick={() => setShowForm(false)} disabled={submitting} className="text-gray-400 hover:text-gray-600"><X size={18} /></button>
                    </div>
                    <form onSubmit={handleSubmit}>
                    <fieldset disabled={submitting} className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4">
                        <div>
                            <label className="label" htmlFor="assignment-teacher">Teacher</label>
                            <select id="assignment-teacher" className="input" value={form.teacherId} onChange={(e) => setForm({ ...form, teacherId: e.target.value })} required>
                                <option value="">Select Teacher</option>
                                {teachers.map((t) => (
                                    <option key={t.id} value={t.id}>{t.name}</option>
                                ))}
                            </select>
                        </div>
                        <div>
                            <label className="label" htmlFor="assignment-section">Section</label>
                            <select id="assignment-section" className="input" value={formSectionId} onChange={(e) => setForm({ ...form, sectionId: e.target.value, subjectIds: [] })} required>
                                <option value="">Select Section</option>
                                {grades.flatMap((g) =>
                                    (g.sections || []).map((s) => (
                                        <option key={s.id} value={s.id}>{g.name} - Section {s.name}</option>
                                    ))
                                )}
                            </select>
                        </div>
                        <div>
                            <label className="label" htmlFor="assignment-type">Assignment Type</label>
                            <select id="assignment-type" className="input" value={form.isClassTeacher ? "class" : "subject"}
                                onChange={(e) => setForm({ ...form, isClassTeacher: e.target.value === "class", subjectIds: [] })}>
                                <option value="subject">Subject Teacher</option>
                                <option value="class">Class Teacher</option>
                            </select>
                        </div>
                        <div className="col-span-full">
                                <p className="label">Subjects taught {form.isClassTeacher ? "(optional)" : "(required)"}</p>
                                <p className="text-sm text-gray-500 mb-3">Select only the subjects this teacher teaches in the selected section.</p>
                                {loadingSubjects ? <p className="text-sm text-gray-500">Loading subjects…</p> : subjectsError ? <p className="text-sm text-red-600">Subjects could not be loaded.</p> : subjects.length === 0 ? <p className="text-sm text-gray-500">No subjects configured for this grade.</p> : (
                                    <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2">
                                        {subjects.map(subject => (
                                            <label key={subject.id} className={`flex items-center gap-2 rounded-lg border p-3 cursor-pointer ${form.subjectIds.includes(subject.id) ? "border-teal-600 bg-teal-50" : "border-gray-200"}`}>
                                                <input type="checkbox" checked={form.subjectIds.includes(subject.id)} onChange={e => setForm(previous => ({ ...previous, subjectIds: e.target.checked ? [...previous.subjectIds, subject.id] : previous.subjectIds.filter(id => id !== subject.id) }))} />
                                                {subject.name}
                                            </label>
                                        ))}
                                    </div>
                                )}
                            </div>
                        <div>
                            <label className="flex items-center gap-2 text-sm cursor-pointer mt-6">
                                <input type="checkbox" checked={form.isTemporary} onChange={(e) => setForm({ ...form, isTemporary: e.target.checked })} className="rounded" />
                                Temporary / Relief
                            </label>
                        </div>
                        {form.isTemporary && (
                            <div>
                                <label className="label" htmlFor="assignment-expires">Expires On</label>
                                <input id="assignment-expires" type="date" className="input" value={form.expiresAt} onChange={(e) => setForm({ ...form, expiresAt: e.target.value })} />
                            </div>
                        )}
                        <div className="col-span-full flex justify-end">
                            <button type="submit" className="btn-primary" disabled={submitting || Boolean(!form.teacherId || !formSectionId || (!form.isClassTeacher && (!form.subjectIds.length || loadingSubjects || subjectsError)))}>{submitting ? "Assigning…" : "Assign"}</button>
                        </div>
                    </fieldset>
                    </form>
                </div>
            )}

            {loading ? (
                <div className="card p-8 text-center text-gray-400">Loading...</div>
            ) : (
                <>
                    {/* Class Teachers */}
                    <div className="mb-6">
                        <h3 className="text-sm font-semibold text-gray-500 uppercase tracking-wider mb-3 flex items-center gap-2">
                            <Shield size={14} /> Class Teachers
                        </h3>
                        {classTeacherAssignments.length === 0 ? (
                            <div className="card p-5 text-center text-sm text-gray-400">No class teachers assigned{selectedSection ? " for this section" : ""}</div>
                        ) : (
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                                {classTeacherAssignments.map((a) => (
                                    <div key={a.id} className={`card p-4 ${a.isTemporary ? "border-amber-300 bg-amber-50/30" : ""}`}>
                                        <div className="flex items-center justify-between">
                                            <div>
                                                <p className="font-semibold text-primary">{a.teacher.name}</p>
                                                {a.teacher.email && <p className="text-xs text-gray-400">{a.teacher.email}</p>}
                                                <p className="text-xs text-gray-500 mt-1">
                                                    Class Teacher — {a.section.grade.name}, Section {a.section.name}
                                                </p>
                                                {a.isTemporary && (
                                                    <span className="inline-flex items-center gap-1 text-xs text-amber-700 bg-amber-100 px-2 py-0.5 rounded-full mt-1">
                                                        <Clock size={10} /> Temporary{a.expiresAt ? ` · Until ${new Date(a.expiresAt).toLocaleDateString()}` : ""}
                                                    </span>
                                                )}
                                            </div>
                                            <button onClick={() => handleDelete(a.id, a.isTemporary)} className="p-1.5 hover:bg-red-50 rounded-lg text-gray-400 hover:text-red-600 transition-all">
                                                <Trash2 size={14} />
                                            </button>
                                        </div>
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>

                    {/* Subject Teachers */}
                    <div>
                        <h3 className="text-sm font-semibold text-gray-500 uppercase tracking-wider mb-3 flex items-center gap-2">
                            <BookOpen size={14} /> Subject Teachers
                        </h3>
                        {groupedSubjects.length === 0 ? (
                            <div className="card p-5 text-center text-sm text-gray-400">No subject teachers assigned{selectedSection ? " for this section" : ""}</div>
                        ) : (
                            <div className="card overflow-hidden">
                                <div className="hidden md:grid md:grid-cols-[minmax(0,1fr)_minmax(0,.75fr)_minmax(0,2.25fr)] gap-4 table-header px-5 py-3 text-sm">
                                    <span>Teacher</span><span>Grade & Section</span><span>Subjects taught</span>
                                </div>
                                <ul aria-label="Subject teacher assignments" className="divide-y divide-gray-100">
                                    {groupedSubjects.map(([key, group]) => {
                                        const { teacher, section } = group[0];
                                        return (
                                            <li key={key} className="grid grid-cols-1 md:grid-cols-[minmax(0,1fr)_minmax(0,.75fr)_minmax(0,2.25fr)] gap-3 md:gap-4 px-4 sm:px-5 py-4 text-sm">
                                                <div className="min-w-0">
                                                    <p className="font-medium text-primary break-words">{teacher.name}</p>
                                                    {teacher.email && <p className="text-xs text-gray-500 break-all">{teacher.email}</p>}
                                                </div>
                                                <div className="min-w-0 text-gray-600">
                                                    <span className="md:hidden text-xs text-gray-500 mr-2">Grade & Section:</span>
                                                    {section.grade.name} - {section.name}
                                                </div>
                                                <div className="min-w-0">
                                                    <p className="mb-2 text-xs text-gray-500">{group.length} {group.length === 1 ? "subject" : "subjects"}</p>
                                                    <div className="flex flex-wrap gap-2">
                                                        {group.map(a => (
                                                            <div key={a.id} className={`inline-flex max-w-full items-center gap-2 rounded-lg border pl-2.5 pr-1 py-1 text-sm ${a.isTemporary ? "border-amber-200 bg-amber-50" : "border-teal-100 bg-teal-50/60"}`}>
                                                                <div className="min-w-0">
                                                                    <p className="font-medium text-slate-800 break-words">{a.subject?.name || "—"}</p>
                                                                    {a.isTemporary ? (
                                                                        <span className="flex flex-wrap items-center gap-1 text-xs text-amber-800">
                                                                            <Clock size={10} aria-hidden="true" /> Temporary{a.expiresAt ? ` · Until ${new Date(a.expiresAt).toLocaleDateString()}` : ""}
                                                                        </span>
                                                                    ) : <span className="block text-xs text-teal-800">Permanent</span>}
                                                                </div>
                                                                <button type="button"
                                                                    onClick={() => handleDelete(a.id, a.isTemporary, a)}
                                                                    aria-label={`${a.isTemporary ? "Revoke" : "Remove"} ${a.subject?.name ?? "subject"} assignment for ${teacher.name} in ${section.grade.name} - ${section.name}`}
                                                                    title={a.isTemporary ? "Revoke this subject assignment" : "Remove this subject assignment"}
                                                                    className="shrink-0 p-2 rounded-md text-gray-500 hover:bg-red-100 hover:text-red-700 focus-visible:outline-2 focus-visible:outline-red-600">
                                                                    <Trash2 size={14} aria-hidden="true" />
                                                                </button>
                                                            </div>
                                                        ))}
                                                    </div>
                                                </div>
                                            </li>
                                        );
                                    })}
                                </ul>
                            </div>
                        )}
                    </div>
                </>
            )}
        </div>
    );
}