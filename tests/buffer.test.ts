import { describe, it, expect } from "vitest";
import { SequenceBuffer } from "@/lib/buffer/SequenceBuffer";

interface E {
  seq: number;
  tag?: string;
}
const e = (seq: number, tag?: string): E => ({ seq, tag });
const seqs = (arr: E[]): number[] => arr.map((x) => x.seq);

describe("SequenceBuffer", () => {
  it("empty buffer: in-order ingest releases immediately", () => {
    const b = new SequenceBuffer<E>();
    expect(seqs(b.ingest(e(1)))).toEqual([1]);
    expect(seqs(b.ingest(e(2)))).toEqual([2]);
    expect(b.lastProcessedSeq).toBe(2);
    expect(b.pendingCount).toBe(0);
  });

  it("single out-of-order element waits until its gap fills", () => {
    const b = new SequenceBuffer<E>();
    expect(seqs(b.ingest(e(2)))).toEqual([]); // gap at 1
    expect(b.pendingCount).toBe(1);
    expect(seqs(b.ingest(e(1)))).toEqual([1, 2]); // 1 unblocks 2
    expect(b.lastProcessedSeq).toBe(2);
  });

  it("deduplicates by seq (chaos sends exact same seq twice)", () => {
    const b = new SequenceBuffer<E>();
    expect(seqs(b.ingest(e(1)))).toEqual([1]);
    expect(seqs(b.ingest(e(1)))).toEqual([]); // duplicate of processed
    expect(seqs(b.ingest(e(3)))).toEqual([]); // buffered
    expect(seqs(b.ingest(e(3)))).toEqual([]); // duplicate of buffered
    expect(b.pendingCount).toBe(1);
    expect(seqs(b.ingest(e(2)))).toEqual([2, 3]);
  });

  it("fully reversed sequence reorders correctly", () => {
    const b = new SequenceBuffer<E>();
    expect(seqs(b.ingest(e(4)))).toEqual([]);
    expect(seqs(b.ingest(e(3)))).toEqual([]);
    expect(seqs(b.ingest(e(2)))).toEqual([]);
    const out = b.ingest(e(1));
    expect(seqs(out)).toEqual([1, 2, 3, 4]);
    expect(b.lastProcessedSeq).toBe(4);
    expect(b.pendingCount).toBe(0);
  });

  it("interleaved gaps release in contiguous bursts", () => {
    const b = new SequenceBuffer<E>();
    expect(seqs(b.ingest(e(1)))).toEqual([1]);
    expect(seqs(b.ingest(e(3)))).toEqual([]);
    expect(seqs(b.ingest(e(5)))).toEqual([]);
    expect(seqs(b.ingest(e(2)))).toEqual([2, 3]); // fills to 3
    expect(seqs(b.ingest(e(4)))).toEqual([4, 5]); // fills to 5
    expect(b.lastProcessedSeq).toBe(5);
  });

  it("preserves payload identity, not just ordering", () => {
    const b = new SequenceBuffer<E>();
    b.ingest(e(2, "two"));
    const out = b.ingest(e(1, "one"));
    expect(out.map((x) => x.tag)).toEqual(["one", "two"]);
  });

  it("ignores stale seqs after a RESUME replay (seq <= lastProcessed)", () => {
    const b = new SequenceBuffer<E>();
    b.ingest(e(1));
    b.ingest(e(2));
    b.ingest(e(3));
    // Replay resends 2 and 3 — already processed, must be dropped.
    expect(seqs(b.ingest(e(2)))).toEqual([]);
    expect(seqs(b.ingest(e(3)))).toEqual([]);
    // The genuinely new frame still flows.
    expect(seqs(b.ingest(e(4)))).toEqual([4]);
  });

  it("reset() restores turn-zero state (seq resets per USER_MESSAGE)", () => {
    const b = new SequenceBuffer<E>();
    b.ingest(e(1));
    b.ingest(e(2));
    expect(b.lastProcessedSeq).toBe(2);
    b.reset();
    expect(b.lastProcessedSeq).toBe(0);
    expect(b.pendingCount).toBe(0);
    // New turn starts again at seq 1 and is NOT treated as a duplicate.
    expect(seqs(b.ingest(e(1)))).toEqual([1]);
  });
});
