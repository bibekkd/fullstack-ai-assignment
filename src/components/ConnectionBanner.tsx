"use client";

// Non-blocking connection indicator (Task 4). It overlays the top of
// the screen and never intercepts pointer events, so the chat stays
// fully scrollable/copyable during a drop. The dot colour is the live
// connection state machine; "reconnecting" shows the backoff attempt.

import { useConnectionStore } from "../stores/connectionStore";
import { backoffDelay } from "../lib/connection/backoff";

const META: Record<
  string,
  { label: string; dot: string; show: boolean }
> = {
  connecting: { label: "Connecting…", dot: "bg-amber-400", show: true },
  open: { label: "Connected", dot: "bg-emerald-500", show: false },
  reconnecting: { label: "Reconnecting", dot: "bg-amber-400", show: true },
  resuming: { label: "Resuming — recovering state", dot: "bg-sky-400", show: true },
  closed: { label: "Disconnected", dot: "bg-rose-500", show: true },
};

export function ConnectionBanner() {
  const state = useConnectionStore((s) => s.state);
  const attempt = useConnectionStore((s) => s.reconnectAttempt);
  const meta = META[state] ?? META["connecting"]!;

  return (
    <div className="pointer-events-none fixed inset-x-0 top-0 z-50 flex justify-center">
      <div
        className={`mt-2 flex items-center gap-2 rounded-full border border-zinc-700 bg-zinc-900/95 px-3 py-1 text-xs shadow-lg transition-opacity ${
          meta.show ? "opacity-100" : "opacity-0"
        }`}
        role="status"
        aria-live="polite"
      >
        <span className={`h-2 w-2 rounded-full ${meta.dot} ${state !== "open" ? "animate-pulse" : ""}`} />
        <span>{meta.label}</span>
        {state === "reconnecting" && attempt > 0 && (
          <span className="text-zinc-500">
            · attempt {attempt} (next in {Math.round(backoffDelay(attempt) / 100) / 10}s)
          </span>
        )}
      </div>
    </div>
  );
}
