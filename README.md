# Agent Console

A from-scratch streaming WebSocket console for the Alchemyst mock agent backend. No AI chat libraries — the streaming renderer, reorder buffer, reconnection state machine, and JSON diff engine are all hand-built.

## Architecture in three sentences

The app is split into a **transport/protocol core** (pure TypeScript, no React) and a **render layer** (React + Zustand) that only ever displays derived state. Every inbound frame flows through one pipeline — `ConnectionManager` (socket lifecycle + backoff) → `AgentClient` (protocol semantics: PONG, TOOL_ACK, RESUME) → `SequenceBuffer` (reorder + dedup by `seq`, scoped per turn) → a pure `streamReducer` (segment state machine) → stores → views. Because ordering, deduplication, and recovery happen *before* anything reaches React, the UI never has to reason about chaos — it just renders an ordered, deduplicated, recovered event stream.

```
WebSocket ─▶ ConnectionManager ─▶ AgentClient ─▶ SequenceBuffer ─▶ streamReducer ─▶ stores ─▶ React
 (raw frames)  (lifecycle,          (PONG/ACK/      (reorder+dedup    (segment        (chat /
               backoff, parse)      RESUME, brain)   per turn)         machine)        trace / context)
```

## WebSocket connection state machine

```mermaid
stateDiagram-v2
    [*] --> connecting
    connecting --> open: socket open
    open --> open: streaming / tool_call / tokens
    open --> reconnecting: drop (no close frame)
    reconnecting --> reconnecting: backoff 0.5→1→2→4→…→10s
    reconnecting --> resuming: socket re-open\nsend RESUME{last_seq} first
    resuming --> open: replayed events drained\nthrough SequenceBuffer
    open --> closed: dispose
    reconnecting --> closed: dispose
```

ASCII fallback:

```
                  drop
   connecting ──▶ open ───────────▶ reconnecting ──┐
       │          ▲  ▲                 │  ▲         │ backoff
       │          │  │ resume done     │  └─────────┘ (0.5→10s)
       │          │  └── resuming ◀─────┘ re-open: RESUME{last_seq} FIRST
       └──────────┘
```

A drop flips the banner to **reconnecting within one tick** (non-blocking — chat stays scrollable). On re-open the client sends `RESUME{last_seq}` as the genuine first frame, enters **resuming** while the server replays history, and returns to **open** once those frames have drained back through the buffer (duplicates are absorbed by the same `seq`-based dedup used in normal streaming).

## What's implemented

| Task | Where |
|---|---|
| 1 — Streaming chat + tool-call interruptions | [streamReducer.ts](src/lib/stream/streamReducer.ts), [Chat/](src/components/Chat) |
| 2 — Agent trace timeline (batched, virtualized, cross-linked) | [traceStore.ts](src/stores/traceStore.ts), [TraceTimeline.tsx](src/components/Timeline/TraceTimeline.tsx) |
| 3 — Context inspector (lazy tree, diff, scrubber) | [jsonDiff.ts](src/lib/diff/jsonDiff.ts), [ContextInspector/](src/components/ContextInspector) |
| 4 — Reconnection + state recovery | [ConnectionManager.ts](src/lib/connection/ConnectionManager.ts), [AgentClient.ts](src/lib/AgentClient.ts) |
| Protocol core | [SequenceBuffer.ts](src/lib/buffer/SequenceBuffer.ts), [protocol/](src/lib/protocol) |

Design rationale (seq/dedup data structure, layout-shift strategy, DOM-consumed vs socket-received recovery, the `TOOL_ACK` race, 50-stream / 100×-length scaling) is in **[DECISIONS.md](DECISIONS.md)**.

## Running it

**Prerequisites:** Node 20+, and Docker (for the agent-server) — or Node to run it directly.

### 1. Start the agent-server

```bash
# Docker (as shipped)
docker build -t agent-server ./agent-server
docker run -p 4747:4747 agent-server                 # normal mode
docker run -p 4747:4747 agent-server --mode chaos    # chaos mode

# …or directly with Node (no Docker)
cd agent-server && npm install && npm run build && npm start          # normal
cd agent-server && npm install && npm run build && npm start -- --mode chaos
```

### 2. Start the console

```bash
npm install
npm run build
npm run start            # http://localhost:3000
# (npm run dev for hot reload)
```

The WebSocket endpoint defaults to `ws://localhost:4747/ws`. Override with `NEXT_PUBLIC_WS_URL` if needed. No other env vars are required.

### 3. Try it

Use the quick-prompt chips or type:

- `hello` — short stream, no tools
- `summarize the Q3 report` — one tool call mid-stream
- `analyze the data` — **two** sequential tool calls (stacking)
- `load the full database schema` — **500KB+** context snapshot (diff + scrubber)
- `write a detailed document` — long response

### 4. Run the tests

```bash
npm test     # vitest: SequenceBuffer, jsonDiff, streamReducer (24 tests)
```

## Verifying protocol compliance

The server records every client interaction at `GET http://localhost:4747/log`. A clean run shows only `ok` verdicts (no `violation` / `unexpected` / `wrong_challenge`). `GET /health` shows live seq/connection; `GET /reset` clears the session.

## Screenshots

> Add screenshots here for the submission:
> - `docs/streaming-with-tool-call.png` — a streamed response frozen around a tool card
> - `docs/trace-timeline.png` — the timeline with a batched token row + linked tool call/result
> - `docs/context-diff.png` — the context inspector showing an added/changed/removed diff

## Chaos screen recording

> Link your 3–5 min chaos-mode recording here (Task 5).
