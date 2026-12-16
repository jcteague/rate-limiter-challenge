import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { parseRateLimitConfig, type ClientKey } from "../../src/config/rate-limit-config.js";
import { counterKey, MemoryFixedWindowStore } from "../../src/rate-limit/rate-limit-store.js";
import { TEST_CONFIG_FILE } from "../support/test-config.js";

const MINUTE = 60_000;
const at = (iso: string): number => Date.parse(iso);

/** Client keys are branded and only the config parser creates them, so tests take them from it. */
function keyOf(clientKey: string): ClientKey {
  const clients = [...parseRateLimitConfig(TEST_CONFIG_FILE).clients.values()];
  const client = clients.find((candidate) => candidate.key === clientKey);
  if (client === undefined) throw new Error(`no client ${clientKey} in TEST_CONFIG_FILE`);
  return client.key;
}

describe("counterKey", () => {
  it("names the client key and the limit", () => {
    expect(counterKey(keyOf("acme"), "all")).toBe("client:acme:all");
    expect(counterKey(keyOf("acme"), "write")).toBe("client:acme:write");
  });

  it("gives each client key its own counter, even on the same tier", () => {
    expect(counterKey(keyOf("initech"), "all")).toBe("client:initech:all");
    expect(counterKey(keyOf("globex"), "all")).toBe("client:globex:all");
  });
});

describe("MemoryFixedWindowStore", () => {
  it("starts a counter at 1, resetting at the end of the aligned window", async () => {
    const store = new MemoryFixedWindowStore();
    await expect(store.increment("k", MINUTE, at("2026-01-01T00:00:30Z"))).resolves.toEqual({
      count: 1,
      resetAt: at("2026-01-01T00:01:00Z"),
    });
  });

  it("counts requests in the same window", async () => {
    const store = new MemoryFixedWindowStore();
    await store.increment("k", MINUTE, at("2026-01-01T00:00:00Z"));
    await store.increment("k", MINUTE, at("2026-01-01T00:00:20Z"));
    await expect(store.increment("k", MINUTE, at("2026-01-01T00:00:40Z"))).resolves.toEqual({
      count: 3,
      resetAt: at("2026-01-01T00:01:00Z"),
    });
  });

  it("keeps the last millisecond in its window and starts a fresh window on the boundary", async () => {
    const store = new MemoryFixedWindowStore();
    await store.increment("k", MINUTE, at("2026-01-01T00:00:10Z"));
    await expect(store.increment("k", MINUTE, at("2026-01-01T00:00:59.999Z"))).resolves.toEqual({
      count: 2,
      resetAt: at("2026-01-01T00:01:00Z"),
    });
    await expect(store.increment("k", MINUTE, at("2026-01-01T00:01:00.000Z"))).resolves.toEqual({
      count: 1,
      resetAt: at("2026-01-01T00:02:00Z"),
    });
  });

  it("starts a new window when the clock jumps forward several windows", async () => {
    const store = new MemoryFixedWindowStore();
    await store.increment("k", MINUTE, at("2026-01-01T00:00:10Z"));
    await expect(store.increment("k", MINUTE, at("2026-01-01T00:05:10Z"))).resolves.toEqual({
      count: 1,
      resetAt: at("2026-01-01T00:06:00Z"),
    });
  });

  it("counts against the stored window when the clock moves backwards", async () => {
    const store = new MemoryFixedWindowStore();
    await store.increment("k", MINUTE, at("2026-01-01T00:01:10Z"));
    await expect(store.increment("k", MINUTE, at("2026-01-01T00:00:50Z"))).resolves.toEqual({
      count: 2,
      resetAt: at("2026-01-01T00:02:00Z"),
    });
  });

  it("keeps separate counters per key", async () => {
    const store = new MemoryFixedWindowStore();
    await store.increment("client:acme:all", MINUTE, at("2026-01-01T00:00:00Z"));
    await expect(
      store.increment("client:globex:all", MINUTE, at("2026-01-01T00:00:00Z")),
    ).resolves.toEqual({
      count: 1,
      resetAt: at("2026-01-01T00:01:00Z"),
    });
  });

  it("gives concurrent increments distinct counts", async () => {
    const store = new MemoryFixedWindowStore();
    const now = at("2026-01-01T00:00:00Z");
    const results = await Promise.all(
      Array.from({ length: 10 }, () => store.increment("k", MINUTE, now)),
    );
    expect(results.map((result) => result.count).sort((a, b) => a - b)).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8, 9, 10,
    ]);
  });
});

describe("MemoryFixedWindowStore properties", () => {
  const windowMs = fc.integer({ min: 1, max: 3_600_000 });
  const times = fc.array(fc.integer({ min: 0, max: 4_102_444_800_000 }), {
    minLength: 1,
    maxLength: 30,
  });

  async function resetTimes(window: number, nows: readonly number[]): Promise<number[]> {
    const store = new MemoryFixedWindowStore();
    const resets: number[] = [];
    for (const now of nows) resets.push((await store.increment("k", window, now)).resetAt);
    return resets;
  }

  it("resetAt is after now, on a window boundary, for any sequence of clock readings", async () => {
    await fc.assert(
      fc.asyncProperty(windowMs, times, async (window, nows) => {
        const resets = await resetTimes(window, nows);
        resets.forEach((resetAt, i) => {
          expect(resetAt).toBeGreaterThan(nows[i] ?? Infinity);
          expect(resetAt % window).toBe(0);
        });
      }),
    );
  });

  it("the window never moves backwards, for any sequence of clock readings", async () => {
    await fc.assert(
      fc.asyncProperty(windowMs, times, async (window, nows) => {
        const resets = await resetTimes(window, nows);
        resets.slice(1).forEach((resetAt, i) => {
          expect(resetAt).toBeGreaterThanOrEqual(resets[i] ?? Infinity);
        });
      }),
    );
  });

  it("counts every call made within one window", async () => {
    await fc.assert(
      fc.asyncProperty(windowMs, fc.integer({ min: 1, max: 50 }), async (window, calls) => {
        const store = new MemoryFixedWindowStore();
        const now = 7 * window;
        let last = 0;
        for (let i = 0; i < calls; i++) last = (await store.increment("k", window, now)).count;
        expect(last).toBe(calls);
      }),
    );
  });
});
