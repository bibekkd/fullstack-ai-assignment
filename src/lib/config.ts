// Single place the WebSocket endpoint is resolved. Defaults to the
// agent-server's documented address so the app runs with zero env setup
// (a hard requirement: `npm install && build && start` must just work).
export const WS_URL =
  process.env.NEXT_PUBLIC_WS_URL ?? "ws://localhost:4747/ws";
