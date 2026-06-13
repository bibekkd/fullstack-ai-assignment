// ─────────────────────────────────────────────────────────────
// SequenceBuffer — reorder + dedup, scoped to one conversation turn.
//
// The server guarantees a gapless, monotonically increasing `seq`
// *per turn* (it resets seq to 0 on every USER_MESSAGE). In chaos
// mode frames arrive out of order and duplicated. This buffer is the
// single place that restores order:
//
//   • holds out-of-order frames keyed by seq until the gap fills
//   • releases them in strict contiguous order (lastProcessed+1, +2…)
//   • deduplicates by seq (duplicates carry the *same* seq)
//
// `lastProcessed` is exactly the value we hand to RESUME.last_seq:
// the highest seq we have fully released downstream. Everything is
// keyed by seq, so dedup and ordering fall out of two checks and a
// drain loop — no timers, no heuristics.
// ─────────────────────────────────────────────────────────────

export interface SeqLike {
  seq: number;
}

export class SequenceBuffer<T extends SeqLike> {
  /** Highest seq released downstream, in contiguous order. */
  private lastProcessed = 0;

  /** Frames received with seq > lastProcessed, not yet releasable. */
  private readonly pending = new Map<number, T>();

  /**
   * Ingest one frame. Returns the frames now releasable, in seq order
   * (possibly empty if this frame fills no gap, possibly many if it
   * was the missing piece unblocking a backlog).
   */
  ingest(message: T): T[] {
    const { seq } = message;

    // Already processed (a duplicate, or a replayed frame after RESUME).
    if (seq <= this.lastProcessed) return [];

    // Buffered duplicate — same seq seen but not yet released.
    if (this.pending.has(seq)) return [];

    this.pending.set(seq, message);

    // Drain every contiguous frame now sitting on top of lastProcessed.
    const released: T[] = [];
    let next = this.lastProcessed + 1;
    let head = this.pending.get(next);
    while (head !== undefined) {
      released.push(head);
      this.pending.delete(next);
      this.lastProcessed = next;
      next += 1;
      head = this.pending.get(next);
    }
    return released;
  }

  /** The seq to put in RESUME.last_seq after a reconnect. */
  get lastProcessedSeq(): number {
    return this.lastProcessed;
  }

  /** How many frames are buffered waiting for a gap to fill. */
  get pendingCount(): number {
    return this.pending.size;
  }

  /**
   * Reset for a new conversation turn. The server zeroes its seq on
   * every USER_MESSAGE, so the client must zero its tracker in lockstep
   * — otherwise the next turn's seq=1 looks like an already-seen frame.
   */
  reset(): void {
    this.lastProcessed = 0;
    this.pending.clear();
  }
}
