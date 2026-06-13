// ─────────────────────────────────────────────────────────────
// Stream reducer — the segment state machine for one response.
//
// A response is an ordered list of *segments*. Text and tool cards
// are SIBLING blocks, never nested, which is the whole trick behind
// "freeze at the token boundary with no reflow":
//
//   • Tokens append to the current OPEN text segment.
//   • A TOOL_CALL seals that text segment (it is now immutable) and
//     pushes a tool segment. Sealed text is never touched again, so
//     the DOM above the tool card cannot reflow.
//   • A TOOL_RESULT fills the matching tool card by call_id. The next
//     token opens a fresh text segment *below* the card.
//
// Sequential tool calls therefore stack naturally: text, card, text,
// card, text… Each segment has a stable id so React keys never churn.
//
// This module is pure (no React, no store) so the interleave logic
// is unit-tested directly.
// ─────────────────────────────────────────────────────────────

import type {
  JsonObject,
  ServerMessage,
} from "../protocol/types";

export type ToolStatus = "waiting" | "acked" | "done" | "unavailable";

export interface TextSegment {
  kind: "text";
  id: string;
  text: string;
  /** Once sealed, this text is immutable and will never reflow. */
  sealed: boolean;
}

export interface ToolSegment {
  kind: "tool";
  id: string;
  call_id: string;
  tool_name: string;
  args: JsonObject;
  result: JsonObject | null;
  status: ToolStatus;
  /** seq of the TOOL_CALL — used for timeline cross-highlighting. */
  callSeq: number;
}

export type Segment = TextSegment | ToolSegment;

export type ResponseStatus = "streaming" | "ended";

export interface AgentResponse {
  stream_id: string;
  segments: Segment[];
  status: ResponseStatus;
}

export function createResponse(stream_id: string): AgentResponse {
  return { stream_id, segments: [], status: "streaming" };
}

function lastSegment(segments: Segment[]): Segment | undefined {
  return segments[segments.length - 1];
}

/**
 * Apply one ordered, deduplicated server frame to a response.
 * Returns a new immutable response (callers rely on identity changes
 * for memoized re-rendering). Frames that don't affect this response
 * (PING, CONTEXT_SNAPSHOT, ERROR, other stream_ids) return the input
 * unchanged.
 */
export function applyServerEvent(
  resp: AgentResponse,
  msg: ServerMessage,
): AgentResponse {
  switch (msg.type) {
    case "TOKEN": {
      if (msg.stream_id !== resp.stream_id) return resp;
      const segments = resp.segments.slice();
      const last = lastSegment(segments);
      if (last && last.kind === "text" && !last.sealed) {
        segments[segments.length - 1] = {
          ...last,
          text: last.text + msg.text,
        };
      } else {
        segments.push({
          kind: "text",
          id: `txt_${resp.stream_id}_${msg.seq}`,
          text: msg.text,
          sealed: false,
        });
      }
      return { ...resp, segments };
    }

    case "TOOL_CALL": {
      if (msg.stream_id !== resp.stream_id) return resp;
      // Defensive: never render the same call_id twice (dedup safety
      // against duplicate/reordered TOOL_CALL frames in chaos mode).
      if (resp.segments.some((s) => s.kind === "tool" && s.call_id === msg.call_id)) {
        return resp;
      }
      const segments = resp.segments.slice();
      const last = lastSegment(segments);
      if (last && last.kind === "text" && !last.sealed) {
        // Seal the in-progress text at the exact token boundary.
        segments[segments.length - 1] = { ...last, sealed: true };
      }
      segments.push({
        kind: "tool",
        id: `tool_${msg.call_id}`,
        call_id: msg.call_id,
        tool_name: msg.tool_name,
        args: msg.args,
        result: null,
        status: "waiting",
        callSeq: msg.seq,
      });
      return { ...resp, segments };
    }

    case "TOOL_RESULT": {
      if (msg.stream_id !== resp.stream_id) return resp;
      let touched = false;
      const segments = resp.segments.map((s) => {
        if (s.kind === "tool" && s.call_id === msg.call_id && s.status !== "done") {
          touched = true;
          return { ...s, result: msg.result, status: "done" as const };
        }
        return s;
      });
      return touched ? { ...resp, segments } : resp;
    }

    case "STREAM_END": {
      if (msg.stream_id !== resp.stream_id) return resp;
      const segments = resp.segments.map((s) =>
        s.kind === "text" && !s.sealed ? { ...s, sealed: true } : s,
      );
      return { ...resp, segments, status: "ended" };
    }

    default:
      return resp;
  }
}

/** Mark a tool card as acknowledged (we sent its TOOL_ACK). */
export function markToolAcked(resp: AgentResponse, callId: string): AgentResponse {
  let touched = false;
  const segments = resp.segments.map((s) => {
    if (s.kind === "tool" && s.call_id === callId && s.status === "waiting") {
      touched = true;
      return { ...s, status: "acked" as const };
    }
    return s;
  });
  return touched ? { ...resp, segments } : resp;
}

/**
 * Mark any still-pending tool cards as "unavailable".
 * Used when a mid-tool-call drop happens and the server's replay can
 * never produce the TOOL_RESULT (it doesn't resume the script) — so
 * the card degrades gracefully instead of hanging forever.
 */
export function markPendingToolsUnavailable(resp: AgentResponse): AgentResponse {
  let touched = false;
  const segments = resp.segments.map((s) => {
    if (s.kind === "tool" && (s.status === "waiting" || s.status === "acked")) {
      touched = true;
      return { ...s, status: "unavailable" as const };
    }
    return s;
  });
  return touched ? { ...resp, segments } : resp;
}

/** Concatenated visible text — used to reconcile against the server /log. */
export function renderedText(resp: AgentResponse): string {
  return resp.segments
    .filter((s): s is TextSegment => s.kind === "text")
    .map((s) => s.text)
    .join("");
}
