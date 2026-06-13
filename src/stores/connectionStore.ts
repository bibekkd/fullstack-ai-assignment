// Connection state machine, surfaced to React for the reconnect banner.
//
// The transport exposes connecting/open/reconnecting/closed. We overlay
// one protocol-level state — "resuming" — for the window between a
// reconnect's socket-open and the moment replayed events stop arriving.
// That gives the full diagram: connecting → open → (drop) →
// reconnecting → resuming → open.

import { create } from "zustand";
import type { ConnectionState } from "../lib/connection/ConnectionManager";

export type UiConnectionState = ConnectionState | "resuming";

interface ConnectionStore {
  state: UiConnectionState;
  reconnectAttempt: number;
  /** Wall-clock ms of the last unexpected drop, for the banner timer. */
  lastDropAt: number | null;
  setState: (state: UiConnectionState) => void;
  setReconnectAttempt: (attempt: number) => void;
  markDrop: () => void;
}

export const useConnectionStore = create<ConnectionStore>((set) => ({
  state: "connecting",
  reconnectAttempt: 0,
  lastDropAt: null,
  setState: (state) => set({ state }),
  setReconnectAttempt: (reconnectAttempt) => set({ reconnectAttempt }),
  markDrop: () => set({ lastDropAt: Date.now() }),
}));
