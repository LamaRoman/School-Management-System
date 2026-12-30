export interface SchoolAccess {
  isActive: boolean;
  deleteAfter?: string | null;
}

export function getSchoolStatus({ isActive, deleteAfter }: SchoolAccess) {
  if (deleteAfter) return "scheduled";
  return isActive ? "active" : "suspended";
}

const statuses = {
  active: { label: "Active", style: "bg-emerald-50 text-emerald-800" },
  suspended: { label: "Suspended", style: "bg-amber-50 text-amber-900" },
  scheduled: { label: "Deletion scheduled", style: "bg-red-50 text-red-800" },
};

export default function SchoolAccessStatus({ school }: { school: SchoolAccess }) {
  const { label, style } = statuses[getSchoolStatus(school)];
  return (
    <span className={`inline-flex w-fit items-center gap-1.5 rounded-full px-2 py-1 text-xs font-semibold ${style}`}>
      <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />
      {label}
    </span>
  );
}
