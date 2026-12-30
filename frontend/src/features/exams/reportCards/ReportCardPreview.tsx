"use client";

import { useRef, useState } from "react";
import useSWR from "swr";
import DataState from "@/components/ui/DataState";
import { ApiResponseError } from "@/lib/api";

/**
 * The on-screen report card uses the same HTML as browser printing,
 * so it follows the school's column settings and colour/B&W mode — and can never disagree
 * with the printed card.
 *
 * Shown in a sandboxed iframe: no scripts run in it. `allow-same-origin` is only there so the
 * frame can be sized to its content; without `allow-scripts` the document cannot act on it.
 */
export default function ReportCardPreview({ path, mode }: { path: string; mode: "color" | "bw" }) {
  const sep = path.includes("?") ? "&" : "?";
  const url = `${path}${sep}mode=${mode}`;
  // Keyed by the URL it was fetched for, so switching student / exam / B&W shows "Loading"
  // instead of the previous card, without resetting state inside the effect.
  const { data, error, mutate } = useSWR<{ html: string; paperSize?: "A4" | "A5" }, Error>(url, {
    revalidateOnMount: true,
    revalidateOnFocus: false,
    revalidateOnReconnect: false,
    dedupingInterval: 0,
  });
  const [height, setHeight] = useState(900);
  const frame = useRef<HTMLIFrameElement>(null);

  const html = data?.html ?? null;

  const fit = () => {
    const doc = frame.current?.contentDocument;
    if (doc?.documentElement) setHeight(doc.documentElement.scrollHeight + 8);
  };

  if (error) return <DataState kind={error instanceof ApiResponseError && error.status === 404 ? "empty" : "error"} title={error instanceof ApiResponseError && error.status === 404 ? "No report card available" : "Could not load the report card"} detail={error instanceof ApiResponseError && error.status === 404 ? "Check that results and grading settings exist for this student and exam." : "Try again before printing."} retry={() => void mutate()}/>;
  if (html === null) return <DataState kind="loading" title="Loading report card…" detail="Fetching the selected student's results."/>;

  return (
    <div className="overflow-x-auto">
      <iframe
        ref={frame}
        title="Report card"
        srcDoc={html}
        sandbox="allow-same-origin"
        onLoad={fit}
        className="block mx-auto bg-white border border-gray-200 rounded"
        style={{ width: "100%", minWidth: data?.paperSize === "A5" ? 560 : 795, maxWidth: data?.paperSize === "A5" ? 560 : 795, height }}
      />
    </div>
  );
}
