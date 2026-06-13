// ─────────────────────────────────────────────────────────────
// Runtime validation — the trust boundary.
//
// Anything off the wire is `unknown` until it passes through here.
// In chaos mode the server is adversarial, so we never assume a
// frame is well-formed: we parse, then structurally validate, and
// only then hand a typed `ServerMessage` to the rest of the app.
// A malformed frame returns `null` instead of throwing — a corrupt
// message must never take down the render loop.
// ─────────────────────────────────────────────────────────────

import type { JsonObject, ServerMessage } from "./types";

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function isJsonObject(v: unknown): v is JsonObject {
  return isObject(v);
}

function hasSeq(v: Record<string, unknown>): v is Record<string, unknown> & { seq: number } {
  return typeof v["seq"] === "number" && Number.isFinite(v["seq"]);
}

/**
 * Parse a raw socket frame into a validated ServerMessage.
 * Returns null for anything we can't safely interpret.
 */
export function parseServerMessage(raw: string): ServerMessage | null {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }

  if (!isObject(value)) return null;
  const v = value;
  const type = v["type"];

  switch (type) {
    case "TOKEN":
      if (!hasSeq(v)) return null;
      if (typeof v["text"] !== "string") return null;
      if (typeof v["stream_id"] !== "string") return null;
      return { type, seq: v["seq"], text: v["text"], stream_id: v["stream_id"] };

    case "TOOL_CALL":
      if (!hasSeq(v)) return null;
      if (typeof v["call_id"] !== "string") return null;
      if (typeof v["tool_name"] !== "string") return null;
      if (typeof v["stream_id"] !== "string") return null;
      if (!isJsonObject(v["args"])) return null;
      return {
        type,
        seq: v["seq"],
        call_id: v["call_id"],
        tool_name: v["tool_name"],
        args: v["args"],
        stream_id: v["stream_id"],
      };

    case "TOOL_RESULT":
      if (!hasSeq(v)) return null;
      if (typeof v["call_id"] !== "string") return null;
      if (typeof v["stream_id"] !== "string") return null;
      if (!isJsonObject(v["result"])) return null;
      return {
        type,
        seq: v["seq"],
        call_id: v["call_id"],
        result: v["result"],
        stream_id: v["stream_id"],
      };

    case "CONTEXT_SNAPSHOT":
      if (!hasSeq(v)) return null;
      if (typeof v["context_id"] !== "string") return null;
      if (!isJsonObject(v["data"])) return null;
      return {
        type,
        seq: v["seq"],
        context_id: v["context_id"],
        data: v["data"],
      };

    case "PING":
      if (!hasSeq(v)) return null;
      // A corrupt heartbeat is an *empty* challenge, not a missing one.
      // Empty string is valid input we must echo back verbatim.
      if (typeof v["challenge"] !== "string") return null;
      return { type, seq: v["seq"], challenge: v["challenge"] };

    case "STREAM_END":
      if (!hasSeq(v)) return null;
      if (typeof v["stream_id"] !== "string") return null;
      return { type, seq: v["seq"], stream_id: v["stream_id"] };

    case "ERROR":
      if (!hasSeq(v)) return null;
      if (typeof v["code"] !== "string") return null;
      if (typeof v["message"] !== "string") return null;
      return { type, seq: v["seq"], code: v["code"], message: v["message"] };

    default:
      return null;
  }
}
