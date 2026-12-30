"use client";

import Link from "next/link";
import useSWR from "swr";
import { ArrowRight, CheckCircle2, ChevronDown, Circle } from "lucide-react";

const steps = [
  { key: "academicYear", title: "Activate an academic year", href: "/admin/academic-years" },
  { key: "classes", title: "Add a grade and section", href: "/admin/grades" },
  { key: "subjects", title: "Add a subject", href: "/admin/subjects" },
  { key: "exams", title: "Add an exam type", href: "/admin/exam-types" },
  { key: "teachers", title: "Create a teacher login", href: "/admin/staff" },
  { key: "assignments", title: "Assign a class teacher and a subject teacher to a section", href: "/admin/teacher-assignments" },
  { key: "students", title: "Enroll a student", href: "/admin/admissions" },
] as const;

type Progress = Record<(typeof steps)[number]["key"], boolean>;

export default function SchoolSetupChecklist() {
  const { data, isLoading, error, mutate } = useSWR<Progress>("/analytics/school-setup", {
    revalidateOnMount: true, dedupingInterval: 0,
  });

  if (isLoading) return null;
  if (!data) return error ? (
    <p className="card mb-4 p-4 text-sm text-red-700" role="alert">
      Could not load school setup. <button type="button" className="underline" onClick={() => void mutate()}>Retry</button>
    </p>
  ) : null;

  const completed = steps.filter(step => data[step.key]).length;
  if (completed === steps.length) return null;

  return (
    <details open className="group mb-5 rounded-xl border border-teal-200 bg-white p-4 sm:p-5">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 rounded-sm [&::-webkit-details-marker]:hidden">
        <h2 className="font-sans text-lg font-semibold text-slate-900">School setup checklist</h2>
        <span className="flex shrink-0 items-center gap-2 text-sm font-medium text-slate-600">
          {completed} of {steps.length} complete
          <ChevronDown className="group-open:rotate-180" size={16} aria-hidden />
        </span>
      </summary>
      <p className="mt-2 text-sm text-slate-600">Complete these steps to get your school ready.</p>
      <div role="progressbar" aria-label="School setup progress" aria-valuenow={completed} aria-valuemin={0} aria-valuemax={steps.length} className="mt-3 h-2 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-teal-700" style={{width:`${completed / steps.length * 100}%`}} /></div>
      <ul className="mt-3 divide-y divide-slate-100">
        {steps.map(step => (
          <li key={step.key}>
            <Link href={step.href} className="flex items-center gap-3 rounded-sm py-2.5 text-sm text-primary hover:underline">
              {data[step.key] ? <CheckCircle2 size={17} className="shrink-0 text-emerald-700" aria-hidden />
                : <Circle size={17} className="shrink-0 text-slate-400" aria-hidden />}
              <span className="sr-only">{data[step.key] ? "Complete. " : "Pending. "}</span>
              <span className="min-w-0 flex-1">{step.title}</span>
              <ArrowRight size={15} className="shrink-0" aria-hidden />
            </Link>
          </li>
        ))}
      </ul>
    </details>
  );
}
