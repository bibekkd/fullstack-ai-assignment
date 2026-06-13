"use client";

// Lazy, virtualized, diff-aware JSON tree.
//
// The key to staying interactive at 500KB+: we never materialize the
// whole tree. `buildVisibleNodes` walks only into *expanded* containers,
// producing a flat list of just the rows currently on screen, which we
// then virtualize. A collapsed 200-element array costs exactly one row.
//
// Diff: we merge the previous and current snapshot so we can show keys
// that were *removed* (present in prev, gone in next) alongside added /
// changed ones. Per-node status comes from the pure jsonDiff map, which
// also rolls "changed" up to collapsed ancestors.

import { useMemo, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import type { Json } from "../../lib/protocol/types";
import {
  diffSnapshots,
  ROOT_PATH,
  type DiffStatus,
} from "../../lib/diff/jsonDiff";

interface FlatNode {
  path: string;
  label: string;
  depth: number;
  status: DiffStatus;
  expandable: boolean;
  expanded: boolean;
  /** Primitive display value (null for containers). */
  preview: string;
  removed: boolean;
}

const MISSING = undefined;

function isContainer(v: Json | undefined): v is Json[] | { [k: string]: Json } {
  return typeof v === "object" && v !== null;
}

function previewPrimitive(v: Json | undefined): string {
  if (v === undefined) return "—";
  if (typeof v === "string") return `"${v}"`;
  return String(v);
}

function containerPreview(v: Json[] | { [k: string]: Json }): string {
  return Array.isArray(v)
    ? `[ ${v.length} items ]`
    : `{ ${Object.keys(v).length} keys }`;
}

const STATUS_BG: Record<DiffStatus, string> = {
  added: "bg-emerald-950/60",
  removed: "bg-rose-950/60 line-through opacity-70",
  changed: "bg-amber-950/50",
  unchanged: "",
};

function childKey(path: string, key: string | number): string {
  return typeof key === "number" ? `${path}[${key}]` : `${path}.${key}`;
}

/** Ordered child entries from the merged prev/next view of a container. */
function mergedChildren(
  prev: Json | undefined,
  next: Json | undefined,
): Array<{ label: string; key: string | number; prev: Json | undefined; next: Json | undefined }> {
  const out: Array<{ label: string; key: string | number; prev: Json | undefined; next: Json | undefined }> = [];
  const base = next ?? prev;
  if (Array.isArray(base)) {
    const pLen = Array.isArray(prev) ? prev.length : 0;
    const nLen = Array.isArray(next) ? next.length : 0;
    const max = Math.max(pLen, nLen);
    for (let i = 0; i < max; i++) {
      out.push({
        label: `[${i}]`,
        key: i,
        prev: Array.isArray(prev) ? prev[i] : MISSING,
        next: Array.isArray(next) ? next[i] : MISSING,
      });
    }
    return out;
  }
  const pObj = prev && !Array.isArray(prev) && typeof prev === "object" ? prev : {};
  const nObj = next && !Array.isArray(next) && typeof next === "object" ? next : {};
  const keys: string[] = [];
  const seen = new Set<string>();
  for (const k of Object.keys(nObj)) {
    keys.push(k);
    seen.add(k);
  }
  for (const k of Object.keys(pObj)) if (!seen.has(k)) keys.push(k);
  for (const k of keys) {
    out.push({ label: k, key: k, prev: pObj[k], next: nObj[k] });
  }
  return out;
}

function buildVisibleNodes(
  prev: Json | undefined,
  next: Json,
  expanded: Set<string>,
  diff: Map<string, DiffStatus>,
): FlatNode[] {
  const out: FlatNode[] = [];

  function walk(
    pv: Json | undefined,
    nv: Json | undefined,
    path: string,
    label: string,
    depth: number,
  ): void {
    const value = nv !== MISSING ? nv : pv;
    const removed = nv === MISSING;
    const status = diff.get(path) ?? "unchanged";
    if (!isContainer(value)) {
      out.push({
        path, label, depth, status,
        expandable: false,
        expanded: false,
        preview: previewPrimitive(value),
        removed,
      });
      return;
    }
    const isExpanded = expanded.has(path);
    out.push({
      path, label, depth, status,
      expandable: true,
      expanded: isExpanded,
      preview: containerPreview(value),
      removed,
    });
    if (!isExpanded) return;
    for (const child of mergedChildren(pv, nv)) {
      walk(child.prev, child.next, childKey(path, child.key), child.label, depth + 1);
    }
  }

  walk(prev, next, ROOT_PATH, "root", 0);
  return out;
}

export function JsonTree({
  prev,
  next,
}: {
  prev: Json | undefined;
  next: Json;
}) {
  // Root expanded by default so top-level keys are visible immediately.
  const [expanded, setExpanded] = useState<Set<string>>(
    () => new Set([ROOT_PATH]),
  );

  const diff = useMemo(() => diffSnapshots(prev, next), [prev, next]);
  const nodes = useMemo(
    () => buildVisibleNodes(prev, next, expanded, diff),
    [prev, next, expanded, diff],
  );

  const parentRef = useRef<HTMLDivElement>(null);
  const virtualizer = useVirtualizer({
    count: nodes.length,
    getScrollElement: () => parentRef.current,
    estimateSize: () => 22,
    overscan: 20,
  });

  const toggle = (path: string) =>
    setExpanded((prev2) => {
      const n = new Set(prev2);
      if (n.has(path)) n.delete(path);
      else n.add(path);
      return n;
    });

  return (
    <div ref={parentRef} className="h-full overflow-auto px-2 py-1 text-xs">
      <div style={{ height: virtualizer.getTotalSize(), position: "relative" }}>
        {virtualizer.getVirtualItems().map((vi) => {
          const node = nodes[vi.index];
          if (!node) return null;
          return (
            <div
              key={node.path}
              data-index={vi.index}
              ref={virtualizer.measureElement}
              style={{
                position: "absolute",
                top: 0,
                left: 0,
                width: "100%",
                transform: `translateY(${vi.start}px)`,
              }}
            >
              <div
                className={`flex items-start gap-1 rounded px-1 ${STATUS_BG[node.status]}`}
                style={{ paddingLeft: `${node.depth * 14 + 4}px` }}
              >
                {node.expandable ? (
                  <button
                    onClick={() => toggle(node.path)}
                    className="w-3 shrink-0 select-none text-zinc-500 hover:text-zinc-200"
                  >
                    {node.expanded ? "▾" : "▸"}
                  </button>
                ) : (
                  <span className="w-3 shrink-0" />
                )}
                <span className="text-sky-300">{node.label}</span>
                <span className="text-zinc-600">:</span>
                <span
                  className={
                    node.expandable ? "text-zinc-500" : "break-all text-emerald-200"
                  }
                >
                  {node.preview}
                </span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
