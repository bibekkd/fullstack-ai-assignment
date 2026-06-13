// ─────────────────────────────────────────────────────────────
// Exponential backoff for reconnection.
//
// The spec is exact: 500ms, 1s, 2s, 4s, capped at 10s. Attempt 0
// is the first retry. We keep it as a pure function so it can be
// unit-reasoned and so the ConnectionManager stays free of math.
// ─────────────────────────────────────────────────────────────

export const BACKOFF_BASE_MS = 500;
export const BACKOFF_CAP_MS = 10_000;

/**
 * Delay before reconnection attempt N (0-indexed).
 *   0 → 500, 1 → 1000, 2 → 2000, 3 → 4000, 4 → 8000, 5+ → 10000
 */
export function backoffDelay(attempt: number): number {
  const raw = BACKOFF_BASE_MS * 2 ** Math.max(0, attempt);
  return Math.min(raw, BACKOFF_CAP_MS);
}
