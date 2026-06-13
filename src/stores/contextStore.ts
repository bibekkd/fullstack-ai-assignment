// Context store — snapshots for the Context Inspector (Task 3).
//
// Snapshots are grouped by context_id and kept in arrival order so the
// history scrubber can step through them. The diff for the active step
// is computed lazily in the component (memoized against prev snapshot),
// not here — the store only holds data.

import { create } from "zustand";
import type { JsonObject } from "../lib/protocol/types";

export interface ContextSnapshot {
  seq: number;
  ts: number;
  data: JsonObject;
  /** Approx serialized size, shown in the UI; computed once on ingest. */
  bytes: number;
}

interface ContextStore {
  byId: Record<string, ContextSnapshot[]>;
  order: string[]; // context_ids in first-seen order
  activeId: string | null;
  /** Scrubber index per context_id (defaults to latest). */
  scrub: Record<string, number>;
  addSnapshot: (contextId: string, data: JsonObject, seq: number) => void;
  setActive: (id: string) => void;
  setScrub: (id: string, index: number) => void;
  clear: () => void;
}

export const useContextStore = create<ContextStore>((set) => ({
  byId: {},
  order: [],
  activeId: null,
  scrub: {},

  addSnapshot: (contextId, data, seq) =>
    set((s) => {
      const existing = s.byId[contextId] ?? [];
      // Measuring size is what makes the 500KB case explicit in the UI;
      // do it once here rather than on every render.
      const bytes = JSON.stringify(data).length;
      const snapshot: ContextSnapshot = { seq, ts: Date.now(), data, bytes };
      const list = [...existing, snapshot];
      const order = s.order.includes(contextId) ? s.order : [...s.order, contextId];
      return {
        byId: { ...s.byId, [contextId]: list },
        order,
        activeId: s.activeId ?? contextId,
        // Auto-advance the scrubber to the newest snapshot.
        scrub: { ...s.scrub, [contextId]: list.length - 1 },
      };
    }),

  setActive: (activeId) => set({ activeId }),
  setScrub: (id, index) => set((s) => ({ scrub: { ...s.scrub, [id]: index } })),
  clear: () => set({ byId: {}, order: [], activeId: null, scrub: {} }),
}));
