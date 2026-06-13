import { describe, it, expect } from "vitest";
import { diffSnapshots, ROOT_PATH } from "@/lib/diff/jsonDiff";
import type { Json } from "@/lib/protocol/types";

describe("jsonDiff", () => {
  it("no previous snapshot → everything unchanged", () => {
    const d = diffSnapshots(undefined, { a: 1, b: { c: 2 } });
    expect(d.get(ROOT_PATH)).toBe("unchanged");
    expect(d.get("root.a")).toBe("unchanged");
    expect(d.get("root.b.c")).toBe("unchanged");
  });

  it("detects a changed primitive at depth", () => {
    const prev: Json = { a: { b: { c: 1 } } };
    const next: Json = { a: { b: { c: 2 } } };
    const d = diffSnapshots(prev, next);
    expect(d.get("root.a.b.c")).toBe("changed");
    expect(d.get("root.a.b")).toBe("changed"); // rolls up to ancestors
    expect(d.get("root.a")).toBe("changed");
    expect(d.get(ROOT_PATH)).toBe("changed");
  });

  it("detects added and removed keys", () => {
    const prev: Json = { keep: 1, gone: 2 };
    const next: Json = { keep: 1, added: 3 };
    const d = diffSnapshots(prev, next);
    expect(d.get("root.keep")).toBe("unchanged");
    expect(d.get("root.gone")).toBe("removed");
    expect(d.get("root.added")).toBe("added");
  });

  it("marks a whole added subtree as added", () => {
    const d = diffSnapshots({ x: 1 }, { x: 1, tree: { a: [1, 2], b: "y" } });
    expect(d.get("root.tree")).toBe("added");
    expect(d.get("root.tree.a")).toBe("added");
    expect(d.get("root.tree.a[0]")).toBe("added");
    expect(d.get("root.tree.b")).toBe("added");
  });

  it("treats a type change (object↔primitive) as changed", () => {
    const d = diffSnapshots({ v: { nested: true } }, { v: 5 });
    expect(d.get("root.v")).toBe("changed");
  });

  it("diffs arrays element-wise including length growth", () => {
    const d = diffSnapshots({ list: [1, 2, 3] }, { list: [1, 9, 3, 4] });
    expect(d.get("root.list[0]")).toBe("unchanged");
    expect(d.get("root.list[1]")).toBe("changed");
    expect(d.get("root.list[2]")).toBe("unchanged");
    expect(d.get("root.list[3]")).toBe("added");
    expect(d.get("root.list")).toBe("changed");
  });

  it("identical snapshots → all unchanged (and fast on big payloads)", () => {
    const big: Json = {
      tables: Array.from({ length: 500 }, (_, i) => ({
        id: i,
        cols: ["a", "b", "c"],
        meta: { size: i * 10, ok: true },
      })),
    };
    const clone: Json = JSON.parse(JSON.stringify(big));
    const t0 = performance.now();
    const d = diffSnapshots(big, clone);
    const ms = performance.now() - t0;
    expect(d.get(ROOT_PATH)).toBe("unchanged");
    expect(d.get("root.tables[250].meta.size")).toBe("unchanged");
    expect(ms).toBeLessThan(200); // generous; structural diff is O(n)
  });
});
