"use client";

// Message composer. Owns no protocol logic — it just calls
// client.sendUserMessage, which starts a new turn (resetting the
// per-turn seq tracker). Quick prompts map to the agent-server's
// trigger keywords so evaluators can exercise each scenario fast.

import { useState } from "react";
import type { AgentClient } from "../lib/AgentClient";

const QUICK = [
  { label: "greeting", text: "hello" },
  { label: "1 tool call", text: "summarize the Q3 report" },
  { label: "2 tool calls", text: "analyze the data" },
  { label: "500KB context", text: "load the full database schema" },
  { label: "long response", text: "write a detailed document" },
];

export function Composer({ client }: { client: AgentClient }) {
  const [value, setValue] = useState("");

  const send = (text: string) => {
    if (text.trim().length === 0) return;
    client.sendUserMessage(text);
    setValue("");
  };

  return (
    <div className="border-t border-zinc-800 bg-zinc-950 px-4 py-3">
      <div className="mb-2 flex flex-wrap gap-1">
        {QUICK.map((q) => (
          <button
            key={q.label}
            onClick={() => send(q.text)}
            className="rounded border border-zinc-700 px-2 py-0.5 text-[10px] text-zinc-400 hover:border-zinc-500 hover:text-zinc-200"
          >
            {q.label}
          </button>
        ))}
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          send(value);
        }}
        className="flex gap-2"
      >
        <input
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder="Send a message to the agent…"
          className="flex-1 rounded border border-zinc-700 bg-zinc-900 px-3 py-2 outline-none focus:border-zinc-500"
        />
        <button
          type="submit"
          className="rounded bg-blue-600 px-4 py-2 font-semibold text-white hover:bg-blue-500"
        >
          Send
        </button>
      </form>
    </div>
  );
}
