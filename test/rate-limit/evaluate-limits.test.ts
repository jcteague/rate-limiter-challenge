import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { ClientRecord } from "../../src/config/rate-limit-config.js";
import {
  evaluateLimits,
  pickBindingLimit,
  pickExceededLimit,
  type LimitOutcome,
  type LimitUsage,
  type NonEmpty,
} from "../../src/rate-limit/evaluate-limits.js";
import { LIMIT_NAMES, type RequestClass } from "../../src/rate-limit/limit-names.js";
import {
  MemoryFixedWindowStore,
  type RateLimitStore,
} from "../../src/rate-limit/rate-limit-store.js";
import { FailingStore } from "../fakes/failing-store.js";
import { positiveInt, testClient } from "../support/test-clients.js";

const MINUTE = 60_000;
const NOW = Date.parse("2026-01-01T00:00:00Z");
const RESET = Date.parse("2026-01-01T00:01:00Z");

function usage(name: LimitUsage["name"], max: number, count: number): LimitUsage {
  return { name, max: positiveInt(max), count, resetAt: RESET };
}

interface Requests {
  readonly client: ClientRecord;
  readonly requestClass: RequestClass;
  readonly times?: number;
}

/** Sends `times` requests of one class for a client, returning the last outcome. */
async function send(
  store: RateLimitStore,
  { client, requestClass, times = 1 }: Requests,
): Promise<LimitOutcome> {
  let outcome: LimitOutcome | undefined;
  for (let i = 0; i < times; i++) {
    outcome = await evaluateLimits({ client, requestClass, store, windowMs: MINUTE, now: NOW });
  }
  if (outcome === undefined) throw new Error("send needs times >= 1");
  return outcome;
}

describe("evaluateLimits", () => {
  const globex = testClient("globex"); // standard: all 100, write 20

  it("allows a first read, counting it toward the all limit only", async () => {
    const outcome = await send(new MemoryFixedWindowStore(), {
      client: globex,
      requestClass: "read",
    });
    expect(outcome).toEqual({
      kind: "allowed",
      usages: [usage("all", 100, 1)],
      binding: usage("all", 100, 1),
    });
  });

  it("allows a first write, counting it toward both limits, bound by the write limit", async () => {
    const outcome = await send(new MemoryFixedWindowStore(), {
      client: globex,
      requestClass: "write",
    });
    expect(outcome).toEqual({
      kind: "allowed",
      usages: [usage("all", 100, 1), usage("write", 20, 1)],
      binding: usage("write", 20, 1),
    });
  });

  it("counts writes toward the all limit seen by later reads", async () => {
    const store = new MemoryFixedWindowStore();
    await send(store, { client: globex, requestClass: "write", times: 3 });
    expect(await send(store, { client: globex, requestClass: "read" })).toMatchObject({
      usages: [usage("all", 100, 4)],
    });
  });

  it("allows the request that reaches the max exactly", async () => {
    const outcome = await send(new MemoryFixedWindowStore(), {
      client: globex,
      requestClass: "write",
      times: 20,
    });
    expect(outcome.kind).toBe("allowed");
  });

  it("rejects the write over the write limit, still counting it toward the all limit", async () => {
    const outcome = await send(new MemoryFixedWindowStore(), {
      client: globex,
      requestClass: "write",
      times: 21,
    });
    expect(outcome).toEqual({
      kind: "rejected",
      usages: [usage("all", 100, 21), usage("write", 20, 21)],
      exceeded: usage("write", 20, 21),
    });
  });

  it("rejects a read over the all limit", async () => {
    const outcome = await send(new MemoryFixedWindowStore(), {
      client: globex,
      requestClass: "read",
      times: 101,
    });
    expect(outcome).toEqual({
      kind: "rejected",
      usages: [usage("all", 100, 101)],
      exceeded: usage("all", 100, 101),
    });
  });

  it("uses the client's own tier and counters", async () => {
    const store = new MemoryFixedWindowStore();
    await send(store, { client: globex, requestClass: "read", times: 5 });
    expect(await send(store, { client: testClient("acme"), requestClass: "read" })).toMatchObject({
      usages: [usage("all", 500, 1)],
    });
  });

  it("fails open when the store rejects, carrying the store's error", async () => {
    const outcome = await send(new FailingStore(), { client: globex, requestClass: "write" });
    expect(outcome).toEqual({ kind: "unenforced", cause: new Error("store unavailable") });
  });
});

describe("pickExceededLimit", () => {
  it("returns undefined when no count is over its max", () => {
    expect(pickExceededLimit([usage("all", 100, 100), usage("write", 20, 20)])).toBeUndefined();
  });

  it("returns the one exceeded limit", () => {
    expect(pickExceededLimit([usage("all", 100, 101), usage("write", 20, 20)])).toEqual(
      usage("all", 100, 101),
    );
  });

  it("returns the exceeded limit whose window resets last", () => {
    const later = { ...usage("all", 100, 101), resetAt: RESET + MINUTE };
    expect(pickExceededLimit([later, usage("write", 20, 21)])).toEqual(later);
  });

  it("breaks a reset tie in favor of the write limit, whatever the order", () => {
    const all = usage("all", 100, 101);
    const write = usage("write", 20, 21);
    expect(pickExceededLimit([all, write])).toEqual(write);
    expect(pickExceededLimit([write, all])).toEqual(write);
  });
});

describe("pickBindingLimit", () => {
  it("returns the limit with the least remaining", () => {
    const all = usage("all", 100, 99);
    expect(pickBindingLimit([all, usage("write", 20, 5)])).toEqual(all);
  });

  it("keeps the first of two usages that tie on both remaining and name", () => {
    const first = usage("all", 100, 90);
    expect(pickBindingLimit([first, usage("all", 20, 10)])).toBe(first);
  });

  it("breaks a remaining tie in favor of the write limit, whatever the order", () => {
    const all = usage("all", 100, 90);
    const write = usage("write", 20, 10);
    expect(pickBindingLimit([all, write])).toEqual(write);
    expect(pickBindingLimit([write, all])).toEqual(write);
  });
});

describe("limit picking properties", () => {
  const usageArb = fc.record({
    name: fc.constantFrom(...LIMIT_NAMES),
    max: fc.integer({ min: 1, max: 1000 }).map(positiveInt),
    count: fc.integer({ min: 1, max: 1100 }),
    resetAt: fc.integer({ min: 0, max: 10 }).map((windows) => RESET + windows * MINUTE),
  });
  /** One usage per limit name, in any order, as evaluateLimits could produce. */
  const usagesArb: fc.Arbitrary<NonEmpty<LimitUsage>> = fc
    .tuple(usageArb, usageArb)
    .chain(([a, b]) =>
      fc.constantFrom<NonEmpty<LimitUsage>>(
        [{ ...a, name: "all" }],
        [
          { ...a, name: "all" },
          { ...b, name: "write" },
        ],
        [
          { ...b, name: "write" },
          { ...a, name: "all" },
        ],
      ),
    );
  const remaining = (u: LimitUsage): number => u.max - u.count;
  const rank = (u: LimitUsage): number => LIMIT_NAMES.indexOf(u.name);

  it("pickExceededLimit picks an exceeded limit with the latest reset, or none when none is exceeded", () => {
    fc.assert(
      fc.property(usagesArb, (usages) => {
        const exceeded = usages.filter((u) => u.count > u.max);
        const picked = pickExceededLimit(usages);
        if (exceeded.length === 0) return picked === undefined;
        return (
          picked !== undefined &&
          exceeded.includes(picked) &&
          exceeded.every(
            (u) =>
              u.resetAt < picked.resetAt ||
              (u.resetAt === picked.resetAt && rank(u) <= rank(picked)),
          )
        );
      }),
    );
  });

  it("pickBindingLimit picks a limit with the least remaining, the later name on a tie", () => {
    fc.assert(
      fc.property(usagesArb, (usages) => {
        const picked = pickBindingLimit(usages);
        return (
          usages.includes(picked) &&
          usages.every(
            (u) =>
              remaining(u) > remaining(picked) ||
              (remaining(u) === remaining(picked) && rank(u) <= rank(picked)),
          )
        );
      }),
    );
  });
});
