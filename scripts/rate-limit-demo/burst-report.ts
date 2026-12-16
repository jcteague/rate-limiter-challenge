import type { BurstResponse } from "./send-burst.js";

/**
 * A human-readable report of a burst: one line per response, then how many got each status and
 * when the first 429 came.
 *
 * @example
 * formatBurstReport(responses);
 * // "#1  201  limit=20 remaining=19 reset=60s\n...\n\n201 × 20, 429 × 5\nFirst 429 at request #21; retry after 60s."
 */
export function formatBurstReport(responses: readonly BurstResponse[]): string {
  return [
    ...responses.map(formatResponseLine),
    "",
    countStatuses(responses),
    describeFirstRejection(responses),
  ].join("\n");
}

function formatResponseLine(response: BurstResponse): string {
  const prefix = `#${String(response.index)}  ${String(response.status)}  `;
  // No headers means the limiter failed open: nothing was enforced (spec 001, decision 15).
  if (response.limit === undefined) return `${prefix}(no rate-limit headers)`;
  const { limit, remaining, reset, retryAfter } = response;
  const retry = retryAfter === undefined ? "" : ` retry-after=${retryAfter}s`;
  return `${prefix}limit=${limit} remaining=${String(remaining)} reset=${String(reset)}s${retry}`;
}

/** "201 × 20, 429 × 5", in the order each status first appeared. */
function countStatuses(responses: readonly BurstResponse[]): string {
  const counts = new Map<number, number>();
  for (const { status } of responses) {
    counts.set(status, (counts.get(status) ?? 0) + 1);
  }
  return [...counts].map(([status, count]) => `${String(status)} × ${String(count)}`).join(", ");
}

function describeFirstRejection(responses: readonly BurstResponse[]): string {
  const rejected = responses.find((response) => response.status === 429);
  if (rejected === undefined) return "No request was rate limited.";
  return `First 429 at request #${String(rejected.index)}; retry after ${String(rejected.retryAfter)}s.`;
}
