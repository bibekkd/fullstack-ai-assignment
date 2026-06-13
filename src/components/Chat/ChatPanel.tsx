"use client";

// The chat column. Auto-scrolls to the bottom while streaming, but only
// if the user is already near the bottom — so reading scroll-back during
// a chaos run is never yanked away (important: the panel must stay usable
// during drops).

import { useEffect, useRef } from "react";
import { useChatStore } from "../../stores/chatStore";
import { MessageView } from "./MessageView";

export function ChatPanel() {
  const turns = useChatStore((s) => s.turns);
  const scrollRef = useRef<HTMLDivElement>(null);
  const pinnedRef = useRef(true);

  // Track whether the user is pinned to the bottom.
  const onScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    pinnedRef.current =
      el.scrollHeight - el.scrollTop - el.clientHeight < 80;
  };

  useEffect(() => {
    const el = scrollRef.current;
    if (el && pinnedRef.current) el.scrollTop = el.scrollHeight;
  });

  return (
    <section className="flex min-h-0 flex-1 flex-col">
      <header className="border-b border-zinc-800 px-4 py-2 text-xs uppercase tracking-wide text-zinc-500">
        Chat · streaming response
      </header>
      <div
        ref={scrollRef}
        onScroll={onScroll}
        className="min-h-0 flex-1 overflow-y-auto"
      >
        {turns.length === 0 ? (
          <div className="px-4 py-6 text-zinc-600">
            Send a message to start a turn. Try{" "}
            <code className="text-zinc-400">&quot;analyze the data&quot;</code>{" "}
            (two tool calls),{" "}
            <code className="text-zinc-400">&quot;load the schema&quot;</code>{" "}
            (500KB context), or{" "}
            <code className="text-zinc-400">&quot;hello&quot;</code>.
          </div>
        ) : (
          turns.map((turn) => <MessageView key={turn.id} turn={turn} />)
        )}
      </div>
    </section>
  );
}
