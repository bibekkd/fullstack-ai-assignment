// Trace store — the agent-trace timeline (Task 2).
//
// Append-only event log. Consecutive TOKENs of the same stream are
// *batched on ingest* into a single row ("Streamed N tokens (1.2s)")
// so 30+ events/sec never means 30 rows/sec. Any non-token event
// closes the open batch. Tool calls/results are linked by call_id.
// The list is virtualized in the component, so a growing log stays
// cheap to render.

import { create } from "zustand";
import type { ServerMessage } from "../lib/protocol/types";

export type TraceKind =
  | "TOKENS" // batched token run
  | "TOOL_CALL"
  | "TOOL_RESULT"
  | "CONTEXT_SNAPSHOT"
  | "PING"
  | "PONG"
  | "STREAM_END"
  | "ERROR";

export interface TraceRow {
  id: string;
  kind: TraceKind;
  ts: number;
  seq: number | null;
  /** Last seq for a token batch; same as seq otherwise. */
  lastSeq: number | null;
  label: string;
  detail: string;
  stream_id?: string;
  call_id?: string;
  context_id?: string;
  // Token-batch accumulators:
  tokenCount?: number;
  startTs?: number;
}

export const TRACE_KINDS: TraceKind[] = [
  "TOKENS",
  "TOOL_CALL",
  "TOOL_RESULT",
  "CONTEXT_SNAPSHOT",
  "PING",
  "PONG",
  "STREAM_END",
  "ERROR",
];

interface TraceStore {
  rows: TraceRow[];
  filters: Set<TraceKind>; // active kinds (empty = all)
  search: string;
  rowSeq: number; // monotone id source, survives turn resets
  pushServerEvent: (msg: ServerMessage) => void;
  pushPong: (echo: string, corrupt: boolean) => void;
  toggleFilter: (kind: TraceKind) => void;
  setSearch: (q: string) => void;
  clear: () => void;
}

function makeId(n: number): string {
  return `r${n}`;
}

export const useTraceStore = create<TraceStore>((set) => ({
  rows: [],
  filters: new Set<TraceKind>(),
  search: "",
  rowSeq: 0,

  pushServerEvent: (msg) =>
    set((s) => {
      const ts = Date.now();
      const rows = s.rows;
      const last = rows[rows.length - 1];

      // ── Batch consecutive TOKENs of the same stream ──
      if (msg.type === "TOKEN") {
        if (
          last &&
          last.kind === "TOKENS" &&
          last.stream_id === msg.stream_id
        ) {
          const updated: TraceRow = {
            ...last,
            tokenCount: (last.tokenCount ?? 0) + 1,
            lastSeq: msg.seq,
            ts,
            detail: last.detail + msg.text,
            label: `Streamed ${(last.tokenCount ?? 0) + 1} tokens`,
          };
          const next = rows.slice();
          next[next.length - 1] = updated;
          return { rows: next };
        }
        const id = makeId(s.rowSeq);
        const row: TraceRow = {
          id,
          kind: "TOKENS",
          ts,
          startTs: ts,
          seq: msg.seq,
          lastSeq: msg.seq,
          tokenCount: 1,
          label: "Streamed 1 token",
          detail: msg.text,
          stream_id: msg.stream_id,
        };
        return { rows: [...rows, row], rowSeq: s.rowSeq + 1 };
      }

      // ── Non-token: emit a discrete row (closes any open batch) ──
      const id = makeId(s.rowSeq);
      let row: TraceRow;
      switch (msg.type) {
        case "TOOL_CALL":
          row = {
            id, kind: "TOOL_CALL", ts, seq: msg.seq, lastSeq: msg.seq,
            label: `Tool call · ${msg.tool_name}`,
            detail: JSON.stringify(msg.args),
            stream_id: msg.stream_id, call_id: msg.call_id,
          };
          break;
        case "TOOL_RESULT":
          row = {
            id, kind: "TOOL_RESULT", ts, seq: msg.seq, lastSeq: msg.seq,
            label: "Tool result",
            detail: JSON.stringify(msg.result),
            stream_id: msg.stream_id, call_id: msg.call_id,
          };
          break;
        case "CONTEXT_SNAPSHOT":
          row = {
            id, kind: "CONTEXT_SNAPSHOT", ts, seq: msg.seq, lastSeq: msg.seq,
            label: `Context · ${msg.context_id}`,
            detail: `${Object.keys(msg.data).length} top-level keys`,
            context_id: msg.context_id,
          };
          break;
        case "PING":
          row = {
            id, kind: "PING", ts, seq: msg.seq, lastSeq: msg.seq,
            label: msg.challenge === "" ? "Ping · (corrupt: empty challenge)" : "Ping",
            detail: `challenge=${JSON.stringify(msg.challenge)}`,
          };
          break;
        case "STREAM_END":
          row = {
            id, kind: "STREAM_END", ts, seq: msg.seq, lastSeq: msg.seq,
            label: "Stream end", detail: "", stream_id: msg.stream_id,
          };
          break;
        case "ERROR":
          row = {
            id, kind: "ERROR", ts, seq: msg.seq, lastSeq: msg.seq,
            label: `Error · ${msg.code}`, detail: msg.message,
          };
          break;
        default:
          return s;
      }
      return { rows: [...rows, row], rowSeq: s.rowSeq + 1 };
    }),

  pushPong: (echo, corrupt) =>
    set((s) => {
      const id = makeId(s.rowSeq);
      const row: TraceRow = {
        id, kind: "PONG", ts: Date.now(), seq: null, lastSeq: null,
        label: corrupt ? "Pong · (echoed empty challenge)" : "Pong",
        detail: `echo=${JSON.stringify(echo)}`,
      };
      return { rows: [...s.rows, row], rowSeq: s.rowSeq + 1 };
    }),

  toggleFilter: (kind) =>
    set((s) => {
      const filters = new Set(s.filters);
      if (filters.has(kind)) filters.delete(kind);
      else filters.add(kind);
      return { filters };
    }),

  setSearch: (search) => set({ search }),
  clear: () => set({ rows: [], rowSeq: 0 }),
}));
