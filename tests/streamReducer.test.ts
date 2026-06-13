import { describe, it, expect } from "vitest";
import {
  applyServerEvent,
  createResponse,
  markToolAcked,
  markPendingToolsUnavailable,
  renderedText,
  type AgentResponse,
} from "@/lib/stream/streamReducer";
import type { ServerMessage } from "@/lib/protocol/types";

const SID = "s_1";
const token = (seq: number, text: string): ServerMessage => ({
  type: "TOKEN", seq, text, stream_id: SID,
});
const call = (seq: number, call_id: string, tool: string): ServerMessage => ({
  type: "TOOL_CALL", seq, call_id, tool_name: tool, args: { q: 1 }, stream_id: SID,
});
const result = (seq: number, call_id: string): ServerMessage => ({
  type: "TOOL_RESULT", seq, call_id, result: { ok: true }, stream_id: SID,
});

function run(events: ServerMessage[]): AgentResponse {
  return events.reduce(applyServerEvent, createResponse(SID));
}

describe("streamReducer", () => {
  it("appends tokens into one growing text segment", () => {
    const r = run([token(1, "Hello "), token(2, "world")]);
    expect(r.segments).toHaveLength(1);
    expect(renderedText(r)).toBe("Hello world");
    expect(r.segments[0]).toMatchObject({ kind: "text", sealed: false });
  });

  it("freezes text at the token boundary on a tool call, resumes after", () => {
    const r = run([
      token(1, "Based on "),
      token(2, "the data "),
      call(3, "tc_1", "lookup"),
      result(4, "tc_1"),
      token(5, "it grew 23%"),
    ]);
    // text(sealed) → tool(done) → text(open)
    expect(r.segments.map((s) => s.kind)).toEqual(["text", "tool", "text"]);
    const first = r.segments[0];
    expect(first && first.kind === "text" && first.sealed).toBe(true);
    expect(first && first.kind === "text" && first.text).toBe("Based on the data ");
    const tool = r.segments[1];
    expect(tool && tool.kind === "tool" && tool.status).toBe("done");
    expect(renderedText(r)).toBe("Based on the data it grew 23%");
  });

  it("stacks sequential tool calls without overwriting", () => {
    const r = run([
      token(1, "A"),
      call(2, "tc_1", "fetch"),
      result(3, "tc_1"),
      token(4, "B"),
      call(5, "tc_2", "compute"),
      result(6, "tc_2"),
      token(7, "C"),
    ]);
    expect(r.segments.map((s) => s.kind)).toEqual([
      "text", "tool", "text", "tool", "text",
    ]);
    expect(renderedText(r)).toBe("ABC");
  });

  it("handles a duplicate/reordered TOOL_CALL for the same call_id once", () => {
    const r = run([
      token(1, "x"),
      call(2, "tc_1", "fetch"),
      call(2, "tc_1", "fetch"), // duplicate (same call_id)
      result(3, "tc_1"),
    ]);
    const toolSegs = r.segments.filter((s) => s.kind === "tool");
    expect(toolSegs).toHaveLength(1);
  });

  it("rapid double tool call before any result keeps both cards waiting", () => {
    const r = run([
      call(1, "tc_1", "a"),
      call(2, "tc_2", "b"),
    ]);
    const tools = r.segments.filter((s) => s.kind === "tool");
    expect(tools).toHaveLength(2);
    expect(tools.every((t) => t.kind === "tool" && t.status === "waiting")).toBe(true);
  });

  it("markToolAcked / markPendingToolsUnavailable transition status", () => {
    let r = run([call(1, "tc_1", "a")]);
    r = markToolAcked(r, "tc_1");
    expect(r.segments[0]).toMatchObject({ kind: "tool", status: "acked" });
    r = markPendingToolsUnavailable(r);
    expect(r.segments[0]).toMatchObject({ kind: "tool", status: "unavailable" });
  });

  it("a late TOOL_RESULT still recovers an unavailable card to done", () => {
    let r = run([call(1, "tc_1", "a")]);
    r = markPendingToolsUnavailable(r);
    r = applyServerEvent(r, result(2, "tc_1"));
    expect(r.segments[0]).toMatchObject({ kind: "tool", status: "done" });
  });

  it("STREAM_END seals the trailing text and marks the response ended", () => {
    const r = run([token(1, "done"), { type: "STREAM_END", seq: 2, stream_id: SID }]);
    expect(r.status).toBe("ended");
    expect(r.segments[0]).toMatchObject({ sealed: true });
  });

  it("ignores frames for a different stream_id", () => {
    const other: ServerMessage = { type: "TOKEN", seq: 1, text: "nope", stream_id: "other" };
    const r = run([token(1, "keep"), other]);
    expect(renderedText(r)).toBe("keep");
  });
});
