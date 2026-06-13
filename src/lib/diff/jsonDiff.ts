// ─────────────────────────────────────────────────────────────
// jsonDiff — structural diff between two snapshots of a context.
//
// Produces a flat Map<path, DiffStatus>. The tree renderer looks up
// each node's path to colour it. Container nodes whose descendants
// changed are marked "changed" so a *collapsed* node still shows that
// something underneath it moved — you can scrub diffs without
// expanding 500KB of JSON.
//
// Paths are stable, dotted strings: `root`, `root.tables`,
// `root.tables[3]`, `root.tables[3].name`. The tree builds identical
// keys, so lookup is O(1) per node and the diff is O(n) over keys.
//
// Pure module → unit-tested for add/remove/change, nested depth,
// type changes, arrays, and large payloads.
// ─────────────────────────────────────────────────────────────

import type { Json } from "../protocol/types";

export type DiffStatus = "added" | "removed" | "changed" | "unchanged";

export const ROOT_PATH = "root";

export type DiffMap = Map<string, DiffStatus>;

function isContainer(v: Json): v is Json[] | { [k: string]: Json } {
  return typeof v === "object" && v !== null;
}

function childPath(path: string, key: string | number): string {
  return typeof key === "number" ? `${path}[${key}]` : `${path}.${key}`;
}

/**
 * Walk `value`, marking every node (and its descendants) with `status`.
 * Used when a whole subtree is added or removed.
 */
function markAll(path: string, value: Json, status: DiffStatus, out: DiffMap): void {
  out.set(path, status);
  if (Array.isArray(value)) {
    value.forEach((item, i) => markAll(childPath(path, i), item, status, out));
  } else if (isContainer(value)) {
    for (const key of Object.keys(value)) {
      markAll(childPath(path, key), value[key] as Json, status, out);
    }
  }
}

/**
 * Recursive compare. Returns true if anything at or below `path`
 * changed, so parents can flag themselves "changed" when collapsed.
 */
function walk(path: string, prev: Json, next: Json, out: DiffMap): boolean {
  const prevIsContainer = isContainer(prev);
  const nextIsContainer = isContainer(next);
  const prevIsArray = Array.isArray(prev);
  const nextIsArray = Array.isArray(next);

  // Type or kind changed (object↔array↔primitive) → whole node changed.
  if (prevIsContainer !== nextIsContainer || prevIsArray !== nextIsArray) {
    out.set(path, "changed");
    return true;
  }

  // Both primitives.
  if (!prevIsContainer && !nextIsContainer) {
    if (prev === next) {
      out.set(path, "unchanged");
      return false;
    }
    out.set(path, "changed");
    return true;
  }

  // Both arrays.
  if (prevIsArray && nextIsArray) {
    const max = Math.max(prev.length, next.length);
    let anyChanged = false;
    for (let i = 0; i < max; i++) {
      const cp = childPath(path, i);
      const inPrev = i < prev.length;
      const inNext = i < next.length;
      if (inPrev && inNext) {
        if (walk(cp, prev[i] as Json, next[i] as Json, out)) anyChanged = true;
      } else if (inNext) {
        markAll(cp, next[i] as Json, "added", out);
        anyChanged = true;
      } else {
        markAll(cp, prev[i] as Json, "removed", out);
        anyChanged = true;
      }
    }
    out.set(path, anyChanged ? "changed" : "unchanged");
    return anyChanged;
  }

  // Both objects.
  const prevObj = prev as { [k: string]: Json };
  const nextObj = next as { [k: string]: Json };
  const keys = new Set([...Object.keys(prevObj), ...Object.keys(nextObj)]);
  let anyChanged = false;
  for (const key of keys) {
    const cp = childPath(path, key);
    const inPrev = key in prevObj;
    const inNext = key in nextObj;
    if (inPrev && inNext) {
      if (walk(cp, prevObj[key] as Json, nextObj[key] as Json, out)) anyChanged = true;
    } else if (inNext) {
      markAll(cp, nextObj[key] as Json, "added", out);
      anyChanged = true;
    } else {
      markAll(cp, prevObj[key] as Json, "removed", out);
      anyChanged = true;
    }
  }
  out.set(path, anyChanged ? "changed" : "unchanged");
  return anyChanged;
}

/**
 * Diff `next` against `prev`. With no previous snapshot every node is
 * "unchanged" (nothing to compare). The result is keyed by node path.
 */
export function diffSnapshots(prev: Json | undefined, next: Json): DiffMap {
  const out: DiffMap = new Map();
  if (prev === undefined) {
    markAll(ROOT_PATH, next, "unchanged", out);
    return out;
  }
  walk(ROOT_PATH, prev, next, out);
  return out;
}
