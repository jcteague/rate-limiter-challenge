import { describe, expect, it } from "vitest";
import { formatBurstReport } from "../../../scripts/rate-limit-demo/burst-report.js";
import type { BurstResponse } from "../../../scripts/rate-limit-demo/send-burst.js";

describe("formatBurstReport", () => {
  const allowed = (index: number, remaining: string): BurstResponse => ({
    index,
    status: 201,
    limit: "20",
    remaining,
    reset: "42",
    retryAfter: undefined,
  });
  const rejected = (index: number): BurstResponse => ({
    index,
    status: 429,
    limit: "20",
    remaining: "0",
    reset: "42",
    retryAfter: "42",
  });

  it("prints one line per response, then a summary of statuses and the first rejection", () => {
    const report = formatBurstReport([allowed(1, "1"), allowed(2, "0"), rejected(3), rejected(4)]);

    expect(report).toBe(
      [
        "#1  201  limit=20 remaining=1 reset=42s",
        "#2  201  limit=20 remaining=0 reset=42s",
        "#3  429  limit=20 remaining=0 reset=42s retry-after=42s",
        "#4  429  limit=20 remaining=0 reset=42s retry-after=42s",
        "",
        "201 × 2, 429 × 2",
        "First 429 at request #3; retry after 42s.",
      ].join("\n"),
    );
  });

  it("says when nothing was limited", () => {
    expect(
      formatBurstReport([allowed(1, "19")])
        .split("\n")
        .slice(-2),
    ).toEqual(["201 × 1", "No request was rate limited."]);
  });

  it("marks a response with no rate-limit headers as not enforced", () => {
    const failOpen: BurstResponse = {
      index: 1,
      status: 200,
      limit: undefined,
      remaining: undefined,
      reset: undefined,
      retryAfter: undefined,
    };

    expect(formatBurstReport([failOpen]).split("\n")[0]).toBe("#1  200  (no rate-limit headers)");
  });
});
