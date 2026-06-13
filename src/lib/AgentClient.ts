// ─────────────────────────────────────────────────────────────
// AgentClient — the orchestrator. The single brain that turns a raw
// socket into ordered, recovered application state.
//
//   ConnectionManager ─▶ AgentClient ─▶ SequenceBuffer ─▶ stores
//      (transport)        (protocol)     (order/dedup)     (render)
//
// Everything protocol-semantic lives here and nowhere else:
//   • heartbeat: PONG every PING within 3s, including corrupt
//     (empty-challenge) pings, and WITHOUT double-ponging replayed
//     pings after a RESUME (which would log an `unexpected` verdict).
//   • TOOL_ACK: sent exactly once per call_id (dedup-safe against
//     duplicate / reordered TOOL_CALL frames in chaos).
//   • RESUME: emitted as the genuine first frame on every reconnect,
//     carrying the highest fully-processed seq.
//   • mid-tool-call drop: a watchdog degrades a hung tool card to
//     "unavailable" because the server never replays a result it
//     never generated.
//
// React is not imported here. The UI only ever reads the stores.
// ─────────────────────────────────────────────────────────────

import type { ServerMessage } from "./protocol/types";
import { SequenceBuffer } from "./buffer/SequenceBuffer";
import {
  ConnectionManager,
  type ConnectionState,
} from "./connection/ConnectionManager";
import { useConnectionStore } from "../stores/connectionStore";
import { useChatStore } from "../stores/chatStore";
import { useTraceStore } from "../stores/traceStore";
import { useContextStore } from "../stores/contextStore";

/** After this long with no TOOL_RESULT, a hung card degrades gracefully. */
const TOOL_RESULT_WATCHDOG_MS = 15_000;
/** How long the "resuming" banner shows while replayed events drain. */
const RESUME_WINDOW_MS = 1_200;

export class AgentClient {
  private readonly cm: ConnectionManager;
  private readonly buffer = new SequenceBuffer<ServerMessage>();

  // ── Turn-scoped protocol state (reset on every USER_MESSAGE) ──
  private pongedSeqs = new Set<number>();
  private ackedCallIds = new Set<string>();
  private toolWatchdogs = new Map<string, ReturnType<typeof setTimeout>>();

  private turnCounter = 0;
  private resumeFlipTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(url: string) {
    this.cm = new ConnectionManager(url, {
      onMessage: (m) => this.onMessage(m),
      onOpen: (isReconnect) => this.onOpen(isReconnect),
      onDrop: () => this.onDrop(),
      onStateChange: (s) => this.onStateChange(s),
      onParseError: (raw) => this.onParseError(raw),
    });
  }

  connect(): void {
    this.cm.connect();
  }

  dispose(): void {
    if (this.resumeFlipTimer) clearTimeout(this.resumeFlipTimer);
    this.clearWatchdogs();
    this.cm.dispose();
  }

  // ── Public: user sends a message → new turn ──────────────────

  sendUserMessage(content: string): void {
    const trimmed = content.trim();
    if (trimmed.length === 0) return;

    // The server zeroes seq + history on USER_MESSAGE; mirror that.
    this.buffer.reset();
    this.pongedSeqs.clear();
    this.ackedCallIds.clear();
    this.clearWatchdogs();

    this.turnCounter += 1;
    useChatStore.getState().newTurn(`turn_${this.turnCounter}`, trimmed);
    this.cm.send({ type: "USER_MESSAGE", content: trimmed });
  }

  // ── Connection lifecycle ─────────────────────────────────────

  private onStateChange(state: ConnectionState): void {
    useConnectionStore.getState().setState(state);
    useConnectionStore.getState().setReconnectAttempt(this.cm.reconnectAttempt);
  }

  private onDrop(): void {
    // Non-blocking: just record it; the banner reads connection state.
    useConnectionStore.getState().markDrop();
  }

  private onOpen(isReconnect: boolean): void {
    if (!isReconnect) return; // first connect: nothing to recover

    // RESUME must be the FIRST frame on the new socket. onOpen fires
    // before any inbound message is processed, so this is genuinely
    // first. We send the highest *fully processed* seq — what the DOM
    // has consumed, not merely what the socket received.
    const lastSeq = this.buffer.lastProcessedSeq;
    useConnectionStore.getState().setState("resuming");
    this.cm.send({ type: "RESUME", last_seq: lastSeq });

    if (this.resumeFlipTimer) clearTimeout(this.resumeFlipTimer);
    this.resumeFlipTimer = setTimeout(() => {
      // Replayed events have drained back through the buffer by now.
      if (useConnectionStore.getState().state === "resuming") {
        useConnectionStore.getState().setState("open");
      }
    }, RESUME_WINDOW_MS);
  }

  private onParseError(raw: string): void {
    // A corrupt frame must never crash the loop; we just note it.
    if (typeof console !== "undefined") {
      console.warn("[agent] dropped unparseable frame:", raw.slice(0, 120));
    }
  }

  // ── Inbound frame router ─────────────────────────────────────

  private onMessage(msg: ServerMessage): void {
    // Heartbeat is transport-level liveness: handle immediately,
    // bypassing the reorder buffer so a latency-spiked token can't
    // delay a PONG past the 3s window.
    if (msg.type === "PING") {
      this.handlePing(msg.seq, msg.challenge);
      return;
    }

    // Everything else is ordered + deduplicated before it touches state.
    const released = this.buffer.ingest(msg);
    for (const ev of released) this.processOrdered(ev);
  }

  private handlePing(seq: number, challenge: string): void {
    // Already answered this ping (a replayed/duplicate PING). Re-ponging
    // would hit the server with no pending challenge → `unexpected`.
    if (this.pongedSeqs.has(seq)) return;
    this.pongedSeqs.add(seq);

    const corrupt = challenge === "";
    useTraceStore.getState().pushServerEvent({ type: "PING", seq, challenge });
    // Echo verbatim — including the empty string of a corrupt heartbeat.
    this.cm.send({ type: "PONG", echo: challenge });
    useTraceStore.getState().pushPong(challenge, corrupt);
  }

  private processOrdered(ev: ServerMessage): void {
    // Timeline gets the clean, ordered, deduplicated stream.
    useTraceStore.getState().pushServerEvent(ev);

    switch (ev.type) {
      case "CONTEXT_SNAPSHOT":
        useContextStore.getState().addSnapshot(ev.context_id, ev.data, ev.seq);
        break;

      case "TOKEN":
        useChatStore.getState().ingestStreamEvent(ev);
        break;

      case "TOOL_CALL":
        useChatStore.getState().ingestStreamEvent(ev);
        this.sendAckOnce(ev.call_id);
        this.armWatchdog(ev.call_id);
        break;

      case "TOOL_RESULT":
        useChatStore.getState().ingestStreamEvent(ev);
        this.disarmWatchdog(ev.call_id);
        break;

      case "STREAM_END":
        useChatStore.getState().ingestStreamEvent(ev);
        this.clearWatchdogs();
        break;

      case "ERROR":
        // Surfaced via the timeline; no chat mutation.
        break;
    }
  }

  // ── TOOL_ACK: once per call_id ───────────────────────────────

  private sendAckOnce(callId: string): void {
    if (this.ackedCallIds.has(callId)) return;
    this.ackedCallIds.add(callId);
    this.cm.send({ type: "TOOL_ACK", call_id: callId });
    useChatStore.getState().markToolAcked(callId);
  }

  // ── Tool-result watchdog (mid-call drop survival) ────────────

  private armWatchdog(callId: string): void {
    this.disarmWatchdog(callId);
    const handle = setTimeout(() => {
      this.toolWatchdogs.delete(callId);
      // The server doesn't resume scripts on RESUME, so a result that
      // was never generated will never arrive. Degrade the card.
      useChatStore.getState().markActivePendingUnavailable();
    }, TOOL_RESULT_WATCHDOG_MS);
    this.toolWatchdogs.set(callId, handle);
  }

  private disarmWatchdog(callId: string): void {
    const handle = this.toolWatchdogs.get(callId);
    if (handle) {
      clearTimeout(handle);
      this.toolWatchdogs.delete(callId);
    }
  }

  private clearWatchdogs(): void {
    for (const handle of this.toolWatchdogs.values()) clearTimeout(handle);
    this.toolWatchdogs.clear();
  }
}
