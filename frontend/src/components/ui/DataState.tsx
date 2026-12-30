import { AlertCircle, Inbox, LoaderCircle, RotateCw } from "lucide-react";

export default function DataState({ kind, title, detail, retry }: {
  kind: "loading" | "empty" | "error";
  title: string;
  detail?: string;
  retry?: () => void;
}) {
  const Icon = kind === "loading" ? LoaderCircle : kind === "error" ? AlertCircle : Inbox;
  return (
    <div role={kind === "error" ? "alert" : "status"} aria-live="polite" className="flex min-w-0 flex-col items-center justify-center gap-2 px-4 py-8 text-center">
      <span className={`flex h-10 w-10 items-center justify-center rounded-xl ${kind === "error" ? "bg-amber-50 text-amber-700" : "bg-[#e4f2ee] text-teal-800"}`}>
        <Icon size={21} aria-hidden="true" className={kind === "loading" ? "motion-safe:animate-spin" : ""}/>
      </span>
      <p className="text-[15px] font-semibold text-slate-800">{title}</p>
      {detail && <p className="max-w-md text-sm text-slate-600">{detail}</p>}
      {retry && <button type="button" onClick={retry} className="btn-outline mt-2"><RotateCw size={15} aria-hidden="true"/> Retry</button>}
    </div>
  );
}
