// ─────────────────────────────────────────────────────────────
// ConnectionManager — owns the WebSocket and its lifecycle.
//
// Framework-agnostic, no React. Responsibilities:
//   • open / close / error handling
//   • exponential-backoff reconnection (non-blocking)
//   • parse + validate every inbound frame before emitting it
//   • expose a small connection state machine
//
// It deliberately knows NOTHING about seq ordering, RESUME, tool
// acks or heartbeats — those are protocol *semantics* and live in
// the orchestrator (AgentClient). This layer is pure transport:
// bytes in, validated frames out, plus "we just (re)opened" and
// "we dropped" signals. That separation is what makes the ordering
// and recovery logic independently testable.
// ─────────────────────────────────────────────────────────────

import type { ClientMessage, ServerMessage } from "../protocol/types";
import { parseServerMessage } from "../protocol/guards";
import { backoffDelay } from "./backoff";

export type ConnectionState =
  | "connecting"
  | "open"
  | "reconnecting"
  | "closed";

export interface ConnectionCallbacks {
  /** A frame passed validation. Out-of-order/duplicates are NOT filtered here. */
  onMessage(message: ServerMessage): void;
  /** Socket opened. `isReconnect` is false only for the very first open. */
  onOpen(isReconnect: boolean): void;
  /** Socket closed unexpectedly; a reconnect has been scheduled. */
  onDrop(): void;
  /** Connection state changed (drives the reconnect banner). */
  onStateChange(state: ConnectionState): void;
  /** A frame failed validation (kept for the trace/debugging). */
  onParseError(raw: string): void;
}

export class ConnectionManager {
  private readonly url: string;
  private readonly cb: ConnectionCallbacks;

  private ws: WebSocket | null = null;
  private state: ConnectionState = "closed";
  private attempt = 0;
  private hasConnectedOnce = false;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private intentionalClose = false;

  constructor(url: string, callbacks: ConnectionCallbacks) {
    this.url = url;
    this.cb = callbacks;
  }

  getState(): ConnectionState {
    return this.state;
  }

  private setState(next: ConnectionState): void {
    if (this.state === next) return;
    this.state = next;
    this.cb.onStateChange(next);
  }

  /** Open the socket (or, on reconnect, schedule via backoff). */
  connect(): void {
    if (typeof WebSocket === "undefined") return; // SSR guard
    this.intentionalClose = false;
    this.clearReconnectTimer();
    this.setState(this.hasConnectedOnce ? "reconnecting" : "connecting");
    this.open();
  }

  private open(): void {
    let ws: WebSocket;
    try {
      ws = new WebSocket(this.url);
    } catch {
      this.scheduleReconnect();
      return;
    }
    this.ws = ws;

    ws.onopen = () => {
      const isReconnect = this.hasConnectedOnce;
      this.hasConnectedOnce = true;
      this.attempt = 0;
      this.setState("open");
      // Fires BEFORE any other inbound processing, so the orchestrator
      // can emit RESUME as the genuine first frame on the new socket.
      this.cb.onOpen(isReconnect);
    };

    ws.onmessage = (ev: MessageEvent) => {
      const raw = typeof ev.data === "string" ? ev.data : String(ev.data);
      const parsed = parseServerMessage(raw);
      if (parsed === null) {
        this.cb.onParseError(raw);
        return;
      }
      this.cb.onMessage(parsed);
    };

    ws.onerror = () => {
      // `onclose` always follows; let it drive reconnection.
    };

    ws.onclose = () => {
      this.ws = null;
      if (this.intentionalClose) {
        this.setState("closed");
        return;
      }
      this.cb.onDrop();
      this.scheduleReconnect();
    };
  }

  private scheduleReconnect(): void {
    this.setState("reconnecting");
    const delay = backoffDelay(this.attempt);
    this.attempt += 1;
    this.clearReconnectTimer();
    this.reconnectTimer = setTimeout(() => this.open(), delay);
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  /** Current reconnection attempt count (0 while connected). */
  get reconnectAttempt(): number {
    return this.attempt;
  }

  /**
   * Send a client frame. Returns false if the socket isn't open
   * (the caller decides whether that's fatal — e.g. a PONG that
   * misses its window vs. a USER_MESSAGE that can wait).
   */
  send(message: ClientMessage): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
    this.ws.send(JSON.stringify(message));
    return true;
  }

  /** Intentional shutdown — no reconnect. */
  dispose(): void {
    this.intentionalClose = true;
    this.clearReconnectTimer();
    if (this.ws) {
      this.ws.onclose = null;
      this.ws.onmessage = null;
      this.ws.onerror = null;
      this.ws.onopen = null;
      try {
        this.ws.close();
      } catch {
        /* ignore */
      }
      this.ws = null;
    }
    this.setState("closed");
  }
}
