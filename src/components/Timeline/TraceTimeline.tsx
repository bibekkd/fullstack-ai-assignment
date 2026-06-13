"use client";

// Agent trace timeline (Task 2).
//
// • Append-only log from traceStore; TOKENs are pre-batched on ingest.
// • Virtualized (@tanstack/react-virtual) so a 30+/sec stream renders
//   only the visible rows — never the whole list.
// • Filter chips + search box derive a visible subset.
// • Bidirectional highlight: clicking a TOOL_CALL/TOOL_RESULT row
//   selects its call_id (→ chat scrolls to the card); when the chat
//   selects a call_id, the matching row scrolls into view + pulses.

import { useMemo, useRef, useState, useEffect } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
  useTraceStore,
  TRACE_KINDS,
  type TraceRow,
  type TraceKind,
} from "../../stores/traceStore";
import { useSelectionStore } from "../../stores/selectionStore";

const KIND_COLOR: Record<TraceKind, string> = {
  TOKENS: "text-zinc-400",
  TOOL_CALL: "text-violet-300",
  TOOL_RESULT: "text-emerald-300",
  CONTEXT_SNAPSHOT: "text-sky-300",
  PING: "text-amber-300",
  PONG: "text-amber-200",
  STREAM_END: "text-zinc-500",
  ERROR: "text-rose-300",
};

function rowMatches(row: TraceRow, filters: Set<TraceKind>, q: string): boolean {
  if (filters.size > 0 && !filters.has(row.kind)) return false;
  if (q.length > 0) {
    const hay = `${row.label} ${row.detail}`.toLowerCase();
    if (!hay.includes(q.toLowerCase())) return false;
  }
  return true;
}

export function TraceTimeline() {
  const rows = useTraceStore((s) => s.rows);
  const filters = useTraceStore((s) => s.filters);
  const search = useTraceStore((s) => s.search);
  const toggleFilter = useTraceStore((s) => s.toggleFilter);
  const setSearch = useTraceStore((s) => s.setSearch);

  const selectedCallId = useSelectionStore((s) => s.call_id);
  const source = useSelectionStore((s) => s.source);
  const select = useSelectionStore((s) => s.select);

  const [expanded, setExpanded] = useState<Set<string>>(new Set());

  const visible = useMemo(
    () => rows.filter((r) => rowMatches(r, filters, search)),
    [rows, filters, search],
  );

  const parentRef = useRef<HTMLDivElement>(null);
  const pinnedRef = useRef(true);

  const virtualizer = useVirtualizer({
    count: visible.length,
    getScrollElement: () => parentRef.current,
    estimateSize: () => 30,
    overscan: 12,
  });

  // Auto-follow the tail unless the user scrolled up.
  useEffect(() => {
    const el = parentRef.current;
    if (el && pinnedRef.current) {
      virtualizer.scrollToIndex(visible.length - 1, { align: "end" });
    }
  }, [visible.length, virtualizer]);

  // Chat → timeline: scroll to the selected call's row.
  useEffect(() => {
    if (source !== "chat" || selectedCallId === null) return;
    const idx = visible.findIndex(
      (r) => r.call_id === selectedCallId && r.kind === "TOOL_CALL",
    );
    if (idx >= 0) virtualizer.scrollToIndex(idx, { align: "center" });
  }, [selectedCallId, source, visible, virtualizer]);

  const onScroll = () => {
    const el = parentRef.current;
    if (!el) return;
    pinnedRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
  };

  const toggleExpand = (id: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const items = virtualizer.getVirtualItems();

  return (
    <section className="flex min-h-0 flex-col border-l border-zinc-800">
      <header className="border-b border-zinc-800 px-3 py-2">
        <div className="text-xs uppercase tracking-wide text-zinc-500">
          Trace timeline · {visible.length}/{rows.length} events
        </div>
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="search content…"
          className="mt-2 w-full rounded border border-zinc-700 bg-zinc-900 px-2 py-1 text-xs outline-none focus:border-zinc-500"
        />
        <div className="mt-2 flex flex-wrap gap-1">
          {TRACE_KINDS.map((kind) => {
            const active = filters.has(kind);
            return (
              <button
                key={kind}
                onClick={() => toggleFilter(kind)}
                className={`rounded border px-1.5 py-0.5 text-[10px] ${
                  active
                    ? "border-blue-500 bg-blue-600/20 text-blue-200"
                    : "border-zinc-700 text-zinc-500 hover:text-zinc-300"
                }`}
              >
                {kind}
              </button>
            );
          })}
        </div>
      </header>

      <div ref={parentRef} onScroll={onScroll} className="min-h-0 flex-1 overflow-y-auto">
        <div style={{ height: virtualizer.getTotalSize(), position: "relative", width: "100%" }}>
          {items.map((vi) => {
            const row = visible[vi.index];
            if (!row) return null;
            const isOpen = expanded.has(row.id);
            const isSel = row.call_id !== null && row.call_id === selectedCallId;
            const linkable = row.kind === "TOOL_CALL" || row.kind === "TOOL_RESULT";
            return (
              <div
                key={row.id}
                data-index={vi.index}
                ref={virtualizer.measureElement}
                style={{
                  position: "absolute",
                  top: 0,
                  left: 0,
                  width: "100%",
                  transform: `translateY(${vi.start}px)`,
                }}
              >
                <div
                  onClick={() => {
                    if (linkable && row.call_id) {
                      select({ call_id: row.call_id, seq: row.seq, source: "timeline" });
                    }
                    if (row.kind === "TOKENS") toggleExpand(row.id);
                  }}
                  className={`flex cursor-pointer gap-2 border-b border-zinc-900 px-3 py-1 hover:bg-zinc-900/60 ${
                    isSel ? "bg-blue-900/30 highlight-pulse" : ""
                  } ${linkable ? "border-l-2 border-l-violet-700/40" : ""}`}
                >
                  <span className="w-10 shrink-0 text-right text-[10px] text-zinc-600">
                    {row.seq ?? "—"}
                  </span>
                  <span className={`min-w-0 flex-1 ${KIND_COLOR[row.kind]}`}>
                    <span className="truncate">{row.label}</span>
                    {row.kind === "TOKENS" && row.startTs && (
                      <span className="ml-1 text-[10px] text-zinc-600">
                        ({((row.ts - row.startTs) / 1000).toFixed(1)}s){isOpen ? " ▾" : " ▸"}
                      </span>
                    )}
                    {isOpen && row.detail && (
                      <div className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap break-words rounded bg-zinc-900 p-1 text-[11px] text-zinc-300">
                        {row.detail}
                      </div>
                    )}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
