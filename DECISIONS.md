# DECISIONS

Why the Agent Console is built the way it is. The throughline: **a real-time AI interface is a distributed-systems problem with a render loop attached.** So the hard work happens in a pure transport/protocol core, and React only ever renders already-ordered, already-recovered state.

---

## 1. `seq` ordering & deduplication — data structure and why

**Structure:** [`SequenceBuffer`](src/lib/buffer/SequenceBuffer.ts) — a `Map<number, frame>` of out-of-order frames plus a single integer `lastProcessed`. That's it. No heap, no timers.

Every inbound frame (except heartbeats) passes through `ingest(msg)`:

1. `seq <= lastProcessed` → **drop** (a duplicate, or a replayed frame after RESUME).
2. `pending.has(seq)` → **drop** (a duplicate still waiting in the buffer).
3. otherwise buffer it, then **drain** every contiguous frame sitting on top of `lastProcessed` (`lastProcessed+1, +2, …`), releasing them in order.

**Why a Map keyed by `seq` and not a min-heap or sorted array?** The server guarantees a *gapless, monotonic* `seq` per turn, and chaos only reorders within a window of 4 and duplicates with the *same* `seq`. So the buffer never needs "min-so-far" semantics — it needs "is the next expected seq here yet?", which is an O(1) map probe. Insert and release are amortized O(1); a heap would add a log factor and solve a problem we don't have. Dedup falls out for free: the two cheap guards above cover both duplicate classes (already-processed and still-buffered) without a separate "seen" set.

**Critical subtlety — `seq` resets to 0 every `USER_MESSAGE`.** The server zeroes its `seq` and `eventHistory` on each new turn (verified in `server.ts:handleUserMessage`). If the client didn't mirror that, the next turn's `seq=1` would look like an already-processed frame and get dropped. So `AgentClient.sendUserMessage` calls `buffer.reset()` in lockstep, alongside clearing the per-turn PONG and ACK sets. "Gapless, globally ordered" is therefore **per conversation turn**, and `RESUME.last_seq` is turn-scoped.

`lastProcessed` is exactly the value we send in `RESUME.last_seq` — the highest seq we've **fully released downstream**, i.e. consumed, not merely received (see §3).

---

## 2. Preventing layout shift during tool-call interruptions

**Strategy: structural segments + append-only DOM, not CSS.** A response is an ordered list of sibling **segments** ([`streamReducer.ts`](src/lib/stream/streamReducer.ts)):

```
TextSegment { text, sealed }   |   ToolSegment { call_id, tool_name, args, result, status }
```

- Tokens append to the **current open** text segment.
- A `TOOL_CALL` **seals** that text segment — it becomes immutable — and pushes a tool segment as a *sibling block beneath it*.
- A `TOOL_RESULT` fills the matching tool card by `call_id`. The next token opens a **fresh** text segment below the card.

Sealed text is never touched again, and the tool card is a separate block rather than something inserted *inside* a text node — so nothing above the insertion point re-lays-out. Each segment has a stable `id` (`txt_<stream>_<seq>` / `tool_<call_id>`), so React keys never churn and finished turns are `memo`-ized out of the render path entirely. Freezing at the exact token boundary is thus a **data-model property**, not a `position`/`height` hack. Sequential tool calls stack naturally (text → card → text → card → …) because each call just seals-and-appends.

`whitespace-pre-wrap` preserves the server's exact spacing, so the reconstructed text matches the server `/log` byte-for-byte.

---

## 3. Reconnection state recovery — DOM-consumed vs socket-received

This is the distinction the whole design hinges on. The socket *receives* frames; the buffer only advances `lastProcessed` when a frame is **released to the reducer** — i.e. consumed into render state. A frame that arrived out-of-order and is still sitting in `pending` was *received* but **not consumed**, so it does **not** count toward `last_seq`.

On reconnect ([`AgentClient.onOpen`](src/lib/AgentClient.ts)):

1. The transport fires `onOpen(isReconnect)` **before** any inbound message is processed.
2. We send `RESUME{ last_seq: buffer.lastProcessedSeq }` as the **genuine first frame** — the highest *consumed* seq, so the server replays exactly what the DOM is missing, no more.
3. Replayed frames flow back through the **same** `SequenceBuffer`. Frames `≤ lastProcessed` are dropped as duplicates; gap-fillers slot in and unblock anything that was pending. The DOM stitches forward with no jumps and no double-render.

We send RESUME *before* processing buffered events because the buffer's job is to absorb the replay: if we drained pending frames first we could advance `last_seq` past a gap the server still needs to fill, and lose those frames forever.

**Mid-tool-call drop.** The tool card persists in its `waiting`/`acked` state across the drop (it's render state, untouched by reconnection). If the replayed history contains the `TOOL_RESULT`, the card fills normally. But the server **does not resume the script** on RESUME (confirmed in `server.ts:handleResume`) — so if the drop happened after `TOOL_CALL` but before the result was generated, that result *never existed* and will never be replayed. A 15s watchdog degrades such a card to **"result unavailable after reconnect"** instead of spinning forever. This is a protocol limitation we surface rather than hide.

**Heartbeat across reconnect.** PONGs are handled at the transport level, bypassing the reorder buffer, so a latency-spiked token can't delay a PONG past the 3s window. We echo the challenge *verbatim*, including the empty string of a corrupt PING. We PONG each ping **once, keyed by its `seq`** — replayed pings (history includes PINGs) are recognized as already-answered and ignored, which avoids hitting the server with a PONG it has no pending challenge for.

---

## 4. The protocol failure mode we found: the `TOOL_ACK` timeout race

**Not asked for; documented because it's real.** The server sends `TOOL_CALL`, then blocks up to **5s** for a `TOOL_ACK`; on timeout it `delete`s the pending ack and proceeds to send `TOOL_RESULT` anyway. This creates two race conditions:

1. **Late ACK → `unexpected`.** If chaos delays the `TOOL_CALL`'s *delivery* (latency spikes are 2–8s), our ACK can land *after* the server already timed out and discarded the pending entry. The server logs it `unexpected`. This is **unavoidable from the client** — the 5s clock starts when the server *sends*, but we can't ACK until we *receive*. We minimize the window by ACKing the instant the frame is processed (well inside 2s of receipt), and we accept the residual risk.

2. **Stray ACK from duplicate/reordered `TOOL_CALL`.** A naive client that ACKs on every `TOOL_CALL` render would, under chaos duplication, emit a second ACK with no matching pending call → `unexpected`. We prevent this by ACKing **exactly once per `call_id`** (`ackedCallIds` set), and the reducer also refuses to render a second card for a known `call_id`. Verified: a full run against the live server's `/log` shows only `ok` verdicts.

---

## 5. What changes for 50 concurrent agent streams (an ops dashboard)

The protocol core already generalizes — it's keyed by `stream_id` and `call_id`, not by "the one stream". What changes:

- **One buffer/reducer per `stream_id`**, indexed in a `Map`. `seq` is global per turn, so a single `SequenceBuffer` still orders the multiplexed wire; each released frame is then dispatched to its stream's reducer. The reducer is already stream-scoped (it ignores other `stream_id`s).
- **Rendering becomes the bottleneck, not parsing.** 50 streams × ~20 tokens/s = ~1000 updates/s. I'd (a) keep the per-stream segment stores I already have (granular Zustand selectors mean only the changed stream's card re-renders), (b) **coalesce token application to one `requestAnimationFrame` tick** rather than per-frame `setState`, and (c) virtualize the *grid of streams* so only on-screen streams render at full token cadence; off-screen streams accumulate text and repaint on scroll.
- **Backpressure & memory:** cap retained trace rows per stream (ring buffer) and drop token-level history for inactive streams, keeping only the rendered text. The timeline already batches tokens, which is what makes 30+/s survivable; at 50× I'd also batch *across* streams per frame.

The transport/render separation is what makes this a config change (N buffers, batched flush) rather than a rewrite.

## 6. What changes for 100× longer responses (full document generation)

A 100×-longer response is a memory and DOM-node problem, not a protocol one.

- **Don't keep every token segment in the DOM.** The append-only segment list is correct for chat-length output but unbounded for document-length. I'd **virtualize the chat transcript** the same way the timeline and context tree already are — render only the viewport's segments — and **compact** long runs of sealed text segments into a single immutable blob (they never change, so there's no reason to keep thousands of nodes).
- **Tool cards stay anchored** even when their surrounding text scrolls out, so the structural model is unchanged; only the rendering window shrinks.
- **Snapshot/diff cost:** context diffing is already O(n) and lazy-expanded; for huge contexts I'd memoize diffs per `(context_id, index)` pair (already do) and move the diff computation to a Web Worker so a 5MB snapshot can't block the main thread.
- **Reconnection cost:** `RESUME` replay of a very long turn could be large; the buffer handles it correctly but I'd add a "catching up…" affordance and flush replayed text in batched frames to avoid a synchronous reflow storm.

---

## State management choice: Zustand

The event stream is **high-frequency** (30+ frames/s, bursts higher). Three independent panels (chat, timeline, context) must each re-render *only their slice* — re-rendering the whole tree per token is the failure mode the assignment explicitly calls out. Zustand gives **selector-based subscriptions** with no provider/boilerplate and, crucially, lets the non-React `AgentClient` push state via `store.getState().setX()` from outside the React tree — the orchestrator owns the socket and writes to stores; components read. `useState` would thrash (every token re-renders the owning component and its children); Redux Toolkit is defensible but heavier and its action/dispatch ceremony buys nothing here since our "actions" are protocol frames already normalized by the buffer. The pure logic (buffer, reducer, diff) is framework-agnostic and unit-tested independently of the store, so the state library is a thin, swappable edge.
