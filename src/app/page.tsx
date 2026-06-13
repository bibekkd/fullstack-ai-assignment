"use client";

// The console. Three live panels over one recovered event stream:
//   Chat (Task 1) · Trace timeline (Task 2) · Context inspector (Task 3)
// Reconnection/state-recovery (Task 4) is handled in AgentClient and
// surfaced by the ConnectionBanner. This component only wires the
// singleton client to the layout — no protocol logic lives in React.

import { useAgentClient } from "../hooks/useAgentClient";
import { ConnectionBanner } from "../components/ConnectionBanner";
import { ChatPanel } from "../components/Chat/ChatPanel";
import { Composer } from "../components/Composer";
import { TraceTimeline } from "../components/Timeline/TraceTimeline";
import { ContextInspector } from "../components/ContextInspector/ContextInspector";

export default function Page() {
  const client = useAgentClient();

  return (
    <div className="flex h-screen flex-col">
      <ConnectionBanner />

      <header className="flex items-center justify-between border-b border-zinc-800 px-4 py-2">
        <h1 className="text-sm font-semibold text-zinc-200">
          Agent Console
          <span className="ml-2 text-xs font-normal text-zinc-600">
            ws://localhost:4747/ws
          </span>
        </h1>
        <span className="text-[10px] text-zinc-600">
          streaming · trace · context · reconnect
        </span>
      </header>

      <main className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_360px_440px]">
        <div className="flex min-h-0 flex-col">
          <ChatPanel />
          <Composer client={client} />
        </div>
        <TraceTimeline />
        <ContextInspector />
      </main>
    </div>
  );
}
