"use client";

// Renders one turn: the user's message, then the agent response as an
// ordered list of segments. Sealed text segments are immutable and keyed
// by a stable id, so React never re-touches them — the no-reflow
// guarantee is structural, not a CSS trick. Only the last open text
// segment grows as tokens arrive.

import { memo } from "react";
import type { Turn } from "../../stores/chatStore";
import type { Segment } from "../../lib/stream/streamReducer";
import { ToolCard } from "./ToolCard";

function SegmentView({ seg }: { seg: Segment }) {
  if (seg.kind === "tool") return <ToolCard seg={seg} />;
  // `whitespace-pre-wrap` preserves the server's exact spacing so the
  // reconstructed text matches /log byte-for-byte.
  return (
    <span
      data-seq-text={seg.id}
      className="whitespace-pre-wrap break-words text-zinc-100"
    >
      {seg.text}
    </span>
  );
}

function MessageViewImpl({ turn }: { turn: Turn }) {
  const streaming = turn.response?.status === "streaming";
  return (
    <div className="border-b border-zinc-900 px-4 py-3">
      <div className="mb-2 flex items-start gap-2">
        <span className="select-none rounded bg-blue-600/20 px-1.5 py-0.5 text-xs text-blue-300">
          you
        </span>
        <span className="whitespace-pre-wrap break-words text-zinc-200">
          {turn.userText}
        </span>
      </div>

      <div className="flex items-start gap-2">
        <span className="select-none rounded bg-emerald-600/20 px-1.5 py-0.5 text-xs text-emerald-300">
          agent
        </span>
        <div className="min-w-0 flex-1 leading-relaxed">
          {turn.response === null ? (
            <span className="text-zinc-500">…</span>
          ) : (
            turn.response.segments.map((seg) => (
              <SegmentView key={seg.id} seg={seg} />
            ))
          )}
          {streaming && (
            <span className="ml-0.5 inline-block h-4 w-1.5 animate-pulse bg-zinc-400 align-text-bottom" />
          )}
        </div>
      </div>
    </div>
  );
}

// A finished turn never changes; memo keeps old turns from re-rendering
// while the active turn streams.
export const MessageView = memo(MessageViewImpl);
