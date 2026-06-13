"use client";

// Creates exactly one AgentClient for the page and connects it.
//
// A module-level singleton (not just a ref) keeps a single socket alive
// across React StrictMode's double-mount in dev and across Fast Refresh,
// so we never open two competing connections to a single-session server.

import { useEffect, useRef } from "react";
import { AgentClient } from "../lib/AgentClient";
import { WS_URL } from "../lib/config";

let singleton: AgentClient | null = null;

function getClient(): AgentClient {
  if (singleton === null) {
    singleton = new AgentClient(WS_URL);
    singleton.connect();
  }
  return singleton;
}

export function useAgentClient(): AgentClient {
  const ref = useRef<AgentClient | null>(null);
  if (ref.current === null) ref.current = getClient();

  useEffect(() => {
    // Ensure connection on mount (idempotent if already open).
    getClient();
  }, []);

  return ref.current;
}
