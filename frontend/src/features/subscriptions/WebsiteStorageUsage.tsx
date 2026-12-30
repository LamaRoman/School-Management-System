"use client";
import useSWR from "swr";
import { HardDrive } from "lucide-react";

export interface WebsiteStorageUsageData { usedBytes: number; limitBytes: number; imageMaxMb: number }
export const websiteStorageUsagePath = "/gallery/usage";

export function useWebsiteStorageUsage() {
  return useSWR<WebsiteStorageUsageData>(websiteStorageUsagePath, { revalidateOnFocus: true });
}

const formatMiB = (bytes: number) => (bytes / 1024 / 1024).toLocaleString("en-NP", { maximumFractionDigits: 1 });

export default function WebsiteStorageUsage({ data, error, retry }: { data?: WebsiteStorageUsageData; error?: unknown; retry: () => void }) {
  const percent = data && data.limitBytes > 0 ? Math.min(100, (data.usedBytes / data.limitBytes) * 100) : 0;
  return <section className="mb-4 rounded-xl border border-slate-200 bg-white p-4">
    <div className="flex items-center gap-2 text-sm font-semibold text-slate-800"><HardDrive size={17} className="text-teal-700"/> Shared website media</div>
    {data ? <><div className="mt-2 flex items-center justify-between text-sm text-slate-600"><span>{formatMiB(data.usedBytes)} MiB used</span><span>{formatMiB(data.limitBytes)} MiB allowance</span></div><progress max={100} value={percent} className="mt-2 h-2 w-full overflow-hidden rounded-full bg-slate-100 [&::-webkit-progress-bar]:bg-slate-100 [&::-webkit-progress-value]:bg-teal-700 [&::-moz-progress-bar]:bg-teal-700" aria-label="Shared website media storage used"/>
    {data.usedBytes >= data.limitBytes && <p className="mt-1 text-sm font-medium text-amber-800">Allowance reached. Delete unused media or request additional storage before uploading.</p>}<p className="mt-2 text-xs leading-relaxed text-slate-600">Gallery and announcements share the same limit. Images are automatically resized and compressed to at most {data.imageMaxMb ?? 2} MiB. Raw uploads must be no larger than 15 MiB each, 30 MiB per batch. No video uploads.</p></> : <p role="status" className="mt-2 text-sm text-slate-600">{error ? <>Storage usage unavailable. <button type="button" onClick={retry} className="text-teal-700 underline">Retry</button></> : "Checking storage usage…"}</p>}
  </section>;
}
