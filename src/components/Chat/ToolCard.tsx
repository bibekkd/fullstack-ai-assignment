"use client";

// A tool-call card. It sits as a sibling block between sealed text
// segments — never inline — which is why the text above it cannot
// reflow when it appears. Clicking it selects the call_id (chat →
// timeline highlight); when the timeline selects this call_id, the
// card scrolls into view and pulses.

import { useEffect, useRef } from "react";
import type { ToolSegment } from "../../lib/stream/streamReducer";
import { useSelectionStore } from "../../stores/selectionStore";

const STATUS_META: Record<
  ToolSegment["status"],
  { label: string; cls: string }
> = {
  waiting: { label: "waiting for ack", cls: "text-amber-400 border-amber-700/50" },
  acked: { label: "running…", cls: "text-sky-400 border-sky-700/50" },
  done: { label: "done", cls: "text-emerald-400 border-emerald-700/50" },
  unavailable: {
    label: "result unavailable after reconnect",
    cls: "text-rose-400 border-rose-700/50",
  },
};

export function ToolCard({ seg }: { seg: ToolSegment }) {
  const ref = useRef<HTMLDivElement>(null);
  const selectedCallId = useSelectionStore((s) => s.call_id);
  const source = useSelectionStore((s) => s.source);
  const select = useSelectionStore((s) => s.select);
  const selected = selectedCallId === seg.call_id;
  const meta = STATUS_META[seg.status];

  useEffect(() => {
    if (selected && source === "timeline" && ref.current) {
      ref.current.scrollIntoView({ block: "nearest", behavior: "smooth" });
    }
  }, [selected, source]);

  return (
    <div
      ref={ref}
      key={selected ? `${seg.call_id}-sel` : seg.call_id}
      onClick={() => select({ call_id: seg.call_id, seq: seg.callSeq, source: "chat" })}
      className={`my-2 cursor-pointer rounded-md border bg-zinc-900/70 px-3 py-2 ${
        meta.cls
      } ${selected ? "ring-2 ring-blue-500 highlight-pulse" : ""}`}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="font-semibold text-zinc-200">
          🛠 {seg.tool_name}
        </span>
        <span className="text-xs">
          {(seg.status === "waiting" || seg.status === "acked") && (
            <span className="mr-1 inline-block h-2 w-2 animate-pulse rounded-full bg-current align-middle" />
          )}
          {meta.label}
        </span>
      </div>

      <div className="mt-1 text-xs text-zinc-400">
        <span className="text-zinc-500">args </span>
        <code className="break-all">{JSON.stringify(seg.args)}</code>
      </div>

      {seg.result !== null && (
        <div className="mt-1 border-t border-zinc-800 pt-1 text-xs text-zinc-300">
          <span className="text-zinc-500">result </span>
          <code className="break-all">{JSON.stringify(seg.result)}</code>
        </div>
      )}
    </div>
  );
}
