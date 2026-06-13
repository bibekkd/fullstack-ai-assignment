// Chat store — the user-visible conversation.
//
// One Turn per USER_MESSAGE. Only the latest turn streams (the server
// resets seq per turn, so a turn is the unit of streaming + RESUME).
// The actual segment logic lives in the pure streamReducer; this store
// just holds turns and routes ordered frames into the active turn's
// response. Components subscribe to `turns`, so only the chat panel
// re-renders on a token — the timeline/context panels have their own
// stores.

import { create } from "zustand";
import type { ServerMessage } from "../lib/protocol/types";
import {
  applyServerEvent,
  createResponse,
  markPendingToolsUnavailable,
  markToolAcked,
  type AgentResponse,
} from "../lib/stream/streamReducer";

export interface Turn {
  id: string;
  userText: string;
  response: AgentResponse | null;
}

interface ChatStore {
  turns: Turn[];
  newTurn: (id: string, userText: string) => void;
  /** Route one ordered, deduplicated stream frame into the active turn. */
  ingestStreamEvent: (msg: ServerMessage) => void;
  markToolAcked: (callId: string) => void;
  markActivePendingUnavailable: () => void;
}

function streamIdOf(msg: ServerMessage): string | null {
  if (
    msg.type === "TOKEN" ||
    msg.type === "TOOL_CALL" ||
    msg.type === "TOOL_RESULT" ||
    msg.type === "STREAM_END"
  ) {
    return msg.stream_id;
  }
  return null;
}

function updateActive(
  turns: Turn[],
  fn: (resp: AgentResponse) => AgentResponse,
  ensureStreamId?: string,
): Turn[] {
  if (turns.length === 0) return turns;
  const idx = turns.length - 1;
  const turn = turns[idx];
  if (!turn) return turns;
  let response = turn.response;
  if (response === null) {
    if (ensureStreamId === undefined) return turns; // nothing to attach yet
    response = createResponse(ensureStreamId);
  }
  const nextResponse = fn(response);
  if (nextResponse === turn.response) return turns;
  const next = turns.slice();
  next[idx] = { ...turn, response: nextResponse };
  return next;
}

export const useChatStore = create<ChatStore>((set) => ({
  turns: [],
  newTurn: (id, userText) =>
    set((s) => ({ turns: [...s.turns, { id, userText, response: null }] })),

  ingestStreamEvent: (msg) =>
    set((s) => {
      const sid = streamIdOf(msg);
      if (sid === null) return s; // not a stream-affecting frame
      return { turns: updateActive(s.turns, (r) => applyServerEvent(r, msg), sid) };
    }),

  markToolAcked: (callId) =>
    set((s) => ({ turns: updateActive(s.turns, (r) => markToolAcked(r, callId)) })),

  markActivePendingUnavailable: () =>
    set((s) => ({
      turns: updateActive(s.turns, (r) => markPendingToolsUnavailable(r)),
    })),
}));
