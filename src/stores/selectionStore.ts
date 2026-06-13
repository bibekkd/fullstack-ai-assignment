// Shared selection — drives bidirectional highlight between the chat
// panel and the trace timeline. Clicking a tool card in chat and
// clicking its TOOL_CALL row in the timeline both write here; both
// views read here to decide what to highlight and scroll into view.

import { create } from "zustand";

export interface Selection {
  call_id: string | null;
  seq: number | null;
  /** Which panel initiated the selection, so the other one scrolls. */
  source: "chat" | "timeline" | null;
}

interface SelectionStore extends Selection {
  select: (sel: Partial<Selection>) => void;
  clear: () => void;
}

export const useSelectionStore = create<SelectionStore>((set) => ({
  call_id: null,
  seq: null,
  source: null,
  select: (sel) => set((s) => ({ ...s, ...sel })),
  clear: () => set({ call_id: null, seq: null, source: null }),
}));
