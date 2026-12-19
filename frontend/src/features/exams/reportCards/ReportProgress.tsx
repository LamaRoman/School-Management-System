import { useEffect, useRef } from "react";
import { Check, Circle, Loader2, FileText } from "lucide-react";

export type ReportBatch = { section: string; exam: string };
export type BatchProgress = ReportBatch & {
  server: boolean;
  done: number;
  total: number;
  proceed?: () => void;
};

export default function ReportProgress({ job, cancel }: { job: BatchProgress; cancel: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);

  const { done, total, server, proceed } = job;
  const steps = server
    ? ["Generate class PDF on server", "Prepare download"]
    : ["Load results and template", "Generate report cards", "Load images and fonts"];
  const stage = proceed ? steps.length : server || !total ? 0 : done < total ? 1 : 2;
  const percent = proceed ? 100 : total ? Math.floor(100 * done / total) : undefined;

  return (
    <dialog ref={dialog} aria-labelledby="report-progress-title" onCancel={cancel}
      className="fixed inset-0 m-auto w-[min(92vw,26rem)] rounded-2xl bg-white p-6 text-gray-800 shadow-xl backdrop:bg-slate-950/50">
      <div className="flex items-center gap-3">
        <span className="rounded-xl bg-slate-100 p-3 text-primary"><FileText size={22} /></span>
        <div>
          <h2 id="report-progress-title" className="text-lg font-semibold text-primary">
            {proceed ? "Report cards ready" : "Generating report cards"}
          </h2>
          <p className="text-sm text-gray-600">{job.section} · {job.exam}</p>
        </div>
      </div>
      <ol className="my-6 space-y-2 text-sm">
        {steps.map((label, index) => (
          <li key={label} className="flex items-center gap-2">
            {index < stage ? <Check size={18} className="text-emerald-600" aria-label="Complete" />
              : index === stage ? <Loader2 size={18} className="animate-spin text-primary" aria-label="In progress" />
              : <Circle size={18} className="text-gray-300" aria-label="Pending" />}
            {label}
          </li>
        ))}
      </ol>
      <progress aria-label="Report cards generated" className="block h-2 w-full overflow-hidden rounded-full accent-emerald-600"
        value={percent} max={100} />
      <div role="status" className="mt-2 flex justify-between gap-2 text-sm font-medium">
        <span>{server ? (proceed ? "Class PDF ready" : "Waiting for server…")
          : total ? `${done} of ${total} report cards ${proceed ? "ready" : "generated"}` : "Loading report cards…"}</span>
        {percent !== undefined && <span>{percent}%</span>}
      </div>
      <p className="mt-3 text-xs text-gray-500">{!proceed ? "Please keep this tab open."
        : server ? "The class PDF is ready to download." : "Choose Save as PDF in the print dialog to save a copy."}</p>
      <div className="mt-6 flex justify-end gap-2">
        <button type="button" className="btn-ghost text-sm" onClick={cancel}>Cancel</button>
        {proceed && <button type="button" className="btn-primary text-sm" onClick={proceed}>
          {server ? "Download PDF" : "Print / Save PDF"}
        </button>}
      </div>
    </dialog>
  );
}
