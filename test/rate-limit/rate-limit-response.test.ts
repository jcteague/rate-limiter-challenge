import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { LimitUsage } from "../../src/rate-limit/evaluate-limits.js";
import {
  buildRateLimitHeaders,
  buildTooManyRequestsBody,
  secondsUntil,
} from "../../src/rate-limit/rate-limit-response.js";
import { positiveInt, testClient } from "../support/test-clients.js";

const at = (iso: string): number => Date.parse(iso);
const RESET = at("2026-01-01T00:01:00Z");

function usage(name: LimitUsage["name"], max: number, count: number): LimitUsage {
  return { name, max: positiveInt(max), count, resetAt: RESET };
}

describe("secondsUntil", () => {
  it.each([
    ["42 whole seconds", "2026-01-01T00:00:18Z", 42],
    ["a fraction, rounded up", "2026-01-01T00:00:18.999Z", 42],
    ["a full window", "2026-01-01T00:00:00Z", 60],
    ["the reset moment, clamped to 1", "2026-01-01T00:01:00Z", 1],
    ["a reset in the past, clamped to 1", "2026-01-01T00:01:30Z", 1],
  ])("gives %s", (_case, now, expected) => {
    expect(secondsUntil(RESET, at(now))).toBe(expected);
  });

  it("is the remaining time rounded up to whole seconds, and at least 1, for any resetAt and now", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 2 ** 42 }),
        fc.integer({ min: 0, max: 2 ** 42 }),
        (resetAt, now) => {
          const seconds = secondsUntil(resetAt, now);
          const exact = (resetAt - now) / 1000;
          if (exact <= 1) return seconds === 1;
          return Number.isInteger(seconds) && seconds >= exact && seconds < exact + 1;
        },
      ),
    );
  });
});

describe("buildRateLimitHeaders", () => {
  const now = at("2026-01-01T00:00:00Z");

  it("describes a read's all limit", () => {
    const all = usage("all", 100, 1);
    expect(buildRateLimitHeaders({ usages: [all], reported: all, windowSeconds: 60, now })).toEqual(
      {
        "RateLimit-Limit": "100",
        "RateLimit-Remaining": "99",
        "RateLimit-Reset": "60",
        "RateLimit-Policy": '100;w=60;name="all"',
      },
    );
  });

  it("describes the reported limit and lists every applicable limit in the policy", () => {
    const write = usage("write", 20, 1);
    const headers = buildRateLimitHeaders({
      usages: [usage("all", 100, 1), write],
      reported: write,
      windowSeconds: 60,
      now: at("2026-01-01T00:00:18Z"),
    });
    expect(headers).toEqual({
      "RateLimit-Limit": "20",
      "RateLimit-Remaining": "19",
      "RateLimit-Reset": "42",
      "RateLimit-Policy": '100;w=60;name="all", 20;w=60;name="write"',
    });
  });

  it("clamps remaining to 0 once the count is over the max", () => {
    const write = usage("write", 20, 25);
    const headers = buildRateLimitHeaders({
      usages: [write],
      reported: write,
      windowSeconds: 60,
      now,
    });
    expect(headers["RateLimit-Remaining"]).toBe("0");
  });
});

describe("buildTooManyRequestsBody", () => {
  const now = at("2026-01-01T00:00:18Z");

  it("names the exceeded write limit, the client and the tier, with when to retry", () => {
    const write = usage("write", 20, 21);
    const body = buildTooManyRequestsBody({
      usages: [usage("all", 100, 21), write],
      reported: write,
      windowSeconds: 60,
      now,
      client: testClient("globex"),
    });
    expect(body).toEqual({
      error: "Too Many Requests",
      message: "write limit of 20 requests per 60s exceeded for client globex",
      limit: { name: "write", max: 20, windowSeconds: 60 },
      tier: "standard",
      retryAfterSeconds: 42,
    });
  });

  it("names an exceeded all limit on the premium tier", () => {
    const all = usage("all", 500, 501);
    const body = buildTooManyRequestsBody({
      usages: [all],
      reported: all,
      windowSeconds: 60,
      now,
      client: testClient("acme"),
    });
    expect(body).toEqual({
      error: "Too Many Requests",
      message: "all limit of 500 requests per 60s exceeded for client acme",
      limit: { name: "all", max: 500, windowSeconds: 60 },
      tier: "premium",
      retryAfterSeconds: 42,
    });
  });
});
