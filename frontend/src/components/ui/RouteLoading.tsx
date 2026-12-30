"use client";
import DataState from "./DataState";

export default function RouteLoading() {
  return <div className="mx-auto max-w-3xl p-6"><div className="card"><DataState kind="loading" title="Loading page…" detail="Getting your workspace ready."/></div></div>;
}
