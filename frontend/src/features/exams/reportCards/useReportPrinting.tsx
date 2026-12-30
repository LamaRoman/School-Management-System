import { useEffect, useRef, useState } from "react";
import { printLocally, releaseRetainedPrintFrame } from "./localReportPrint";
import ReportProgress, { type BatchProgress, type ReportBatch } from "./ReportProgress";

export function useReportPrinting() {
  const [job, setJob] = useState<BatchProgress | null>(null);
  const [progress, setProgress] = useState("");
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => { active.current?.abort(); releaseRetainedPrintFrame(); }, []);

  async function printReport(path: string, batch?: ReportBatch) {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    const { signal } = controller;
    const confirm = batch ? () => new Promise<void>((resolve, reject) => {
      signal.throwIfAborted();
      const abort = () => reject(signal.reason);
      signal.addEventListener("abort", abort, { once: true });
      const proceed = () => {
        signal.removeEventListener("abort", abort);
        resolve();
      };
      setJob(current => current && { ...current, proceed });
    }) : undefined;
    try {
      if (batch) setJob({ ...batch, done: 0, total: 0 });
      setProgress("Loading report cards…");
      await printLocally(path, signal, (done, total) => {
        if (batch) setJob(current => current && { ...current, done, total });
        else setProgress("Preparing report card…");
      }, confirm);
    } catch (error) {
      if (!signal.aborted) throw error;
    } finally {
      setJob(null);
      active.current = null;
      setProgress("");
    }
  }

  const printOptions = (
    <div className="mb-3 flex flex-wrap items-center gap-3 text-xs text-gray-600">
      <span>Choose Save as PDF in the print dialog. On Android, select the matching ISO A4 or A5 paper size. Use 100% scale and turn off headers and footers where available.</span>
      {job ? <ReportProgress job={job} cancel={() => active.current?.abort()} /> : <span role="status">{progress}</span>}
      {!job && progress && <button className="btn-ghost text-xs" onClick={() => active.current?.abort()}>Cancel</button>}
    </div>
  );
  return { printReport, printOptions };
}
