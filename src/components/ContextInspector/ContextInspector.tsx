"use client";

// Context Inspector (Task 3): tree + diff + history scrubber.
//
// Snapshots are grouped by context_id. The scrubber is just an index
// into that array; the diff shown is snapshot[i] vs snapshot[i-1], so
// stepping back/forward replays how the agent's context evolved. The
// heavy tree work (lazy expand, virtualization, diff) lives in JsonTree.

import { useContextStore } from "../../stores/contextStore";
import { JsonTree } from "./JsonTree";

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

export function ContextInspector() {
  const byId = useContextStore((s) => s.byId);
  const order = useContextStore((s) => s.order);
  const activeId = useContextStore((s) => s.activeId);
  const scrub = useContextStore((s) => s.scrub);
  const setActive = useContextStore((s) => s.setActive);
  const setScrub = useContextStore((s) => s.setScrub);

  const snapshots = activeId ? byId[activeId] ?? [] : [];
  const index = activeId ? scrub[activeId] ?? snapshots.length - 1 : 0;
  const current = snapshots[index];
  const previous = index > 0 ? snapshots[index - 1] : undefined;

  return (
    <section className="flex min-h-0 flex-col border-l border-zinc-800">
      <header className="border-b border-zinc-800 px-3 py-2">
        <div className="text-xs uppercase tracking-wide text-zinc-500">
          Context inspector
        </div>
        {order.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-1">
            {order.map((id) => (
              <button
                key={id}
                onClick={() => setActive(id)}
                className={`rounded border px-1.5 py-0.5 text-[10px] ${
                  id === activeId
                    ? "border-sky-500 bg-sky-600/20 text-sky-200"
                    : "border-zinc-700 text-zinc-500 hover:text-zinc-300"
                }`}
              >
                {id} ({byId[id]?.length ?? 0})
              </button>
            ))}
          </div>
        )}
      </header>

      {current && activeId ? (
        <>
          <div className="border-b border-zinc-800 px-3 py-2 text-[11px] text-zinc-400">
            <div className="flex items-center justify-between gap-2">
              <span>
                snapshot {index + 1}/{snapshots.length} · seq {current.seq} ·{" "}
                <span className={current.bytes > 500_000 ? "text-amber-300" : ""}>
                  {formatBytes(current.bytes)}
                </span>
              </span>
              <span className="text-zinc-600">
                {previous ? "diff vs prev" : "initial"}
              </span>
            </div>
            {snapshots.length > 1 && (
              <input
                type="range"
                min={0}
                max={snapshots.length - 1}
                value={index}
                onChange={(e) => setScrub(activeId, Number(e.target.value))}
                className="mt-2 w-full accent-sky-500"
              />
            )}
            <div className="mt-1 flex gap-3 text-[10px] text-zinc-600">
              <span><span className="text-emerald-300">■</span> added</span>
              <span><span className="text-rose-300">■</span> removed</span>
              <span><span className="text-amber-300">■</span> changed</span>
            </div>
          </div>
          <div className="min-h-0 flex-1">
            <JsonTree prev={previous?.data} next={current.data} />
          </div>
        </>
      ) : (
        <div className="px-3 py-6 text-zinc-600">
          No context yet. Snapshots appear here as the agent works. Try{" "}
          <code className="text-zinc-400">&quot;load the schema&quot;</code>.
        </div>
      )}
    </section>
  );
}
