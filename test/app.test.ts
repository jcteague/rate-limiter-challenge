import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { parseRateLimitConfig } from "../src/config/rate-limit-config.js";
import { createCapturedLogger } from "./support/captured-logger.js";
import { buildTestApp, sendGets, sendPosts } from "./support/test-app.js";
import { TEST_CONFIG_FILE } from "./support/test-config.js";

const { tiers, clients } = TEST_CONFIG_FILE;

/** The Examples table of the AC-25 scenario outline. */
const AC_25_EXAMPLES = [
  { field: "the whole config", config: null, message: "config must be an object, got null" },
  {
    field: "windowSeconds",
    config: { ...TEST_CONFIG_FILE, windowSeconds: 0 },
    message: "windowSeconds must be a positive integer, got 0",
  },
  {
    field: "tiers",
    config: { ...TEST_CONFIG_FILE, tiers: {} },
    message: "tiers must define at least one tier, got {}",
  },
  {
    field: "tiers.standard.write",
    config: { ...TEST_CONFIG_FILE, tiers: { ...tiers, standard: { all: 100, write: -5 } } },
    message: "tiers.standard.write must be a positive integer, got -5",
  },
  {
    field: "clients.acme",
    config: { ...TEST_CONFIG_FILE, clients: { ...clients, acme: "premium" } },
    message: 'clients.acme must be an object, got "premium"',
  },
  {
    field: "clients.acme.tier",
    config: { ...TEST_CONFIG_FILE, clients: { ...clients, acme: { tier: "gold" } } },
    message: 'clients.acme.tier must be one of "standard", "premium", got "gold"',
  },
];

describe("app", () => {
  it("AC-1: Health check is never rate limited", async () => {
    const { app } = buildTestApp();
    await sendGets(app, "globex", 100);

    const res = await request(app).get("/health");

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: "ok" });
    expect(res.headers).not.toHaveProperty("ratelimit-limit");
  });

  it("AC-3: A request with no client key segment gets 404 without rate-limit headers", async () => {
    const { app } = buildTestApp();

    const res = await request(app).get("/api/");

    expect(res.status).toBe(404);
    expect(res.headers).not.toHaveProperty("ratelimit-limit");
  });

  it("AC-23: Logs every API request but not health checks", async () => {
    const { app, logs } = buildTestApp();

    await request(app).get("/api/globex/hello");
    await request(app).get("/health");

    expect(logs.withMsg("request completed")).toEqual([
      expect.objectContaining({
        level: "info",
        req: expect.objectContaining({ method: "GET", url: "/api/globex/hello" }) as unknown,
        res: expect.objectContaining({ statusCode: 200 }) as unknown,
      }),
    ]);
  });

  it("AC-25: Rejects invalid config with a message naming the bad value", () => {
    for (const { field, config, message } of AC_25_EXAMPLES) {
      expect(() => createApp({ config }), field).toThrow(new Error(message));
    }
  });

  it("rejects a malformed JSON body with 400 before the limiter counts it", async () => {
    const { app } = buildTestApp();

    const malformed = await request(app)
      .post("/api/globex/items")
      .set("Content-Type", "application/json")
      .send("{");
    const [next] = await sendPosts(app, "globex", 1);

    expect(malformed.status).toBe(400);
    expect(malformed.headers).not.toHaveProperty("ratelimit-limit");
    expect(next?.headers["ratelimit-remaining"]).toBe("19");
  });

  it('no longer serves GET /api/hello: its "hello" segment is now an unknown client key', async () => {
    const { app } = buildTestApp();

    const res = await request(app).get("/api/hello");

    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: "Forbidden", message: 'unknown client key "hello"' });
  });

  it("rejects an already-parsed config, naming the field that isn't a plain object", () => {
    const parsed = parseRateLimitConfig(TEST_CONFIG_FILE);

    expect(() => createApp({ config: parsed })).toThrow(
      new Error("tiers must be an object, got a Map"),
    );
  });

  it("builds a working app from the config alone, as server.ts does", async () => {
    // /health, because it isn't logged: the default logger writes to stdout, not to a capture.
    const res = await request(createApp({ config: TEST_CONFIG_FILE })).get("/health");

    expect(res.status).toBe(200);
  });

  it("limits with a real clock and an in-memory store when none is injected", async () => {
    const { logger } = createCapturedLogger("2026-01-01T00:00:00Z");
    const app = createApp({ config: TEST_CONFIG_FILE, logger });

    const res = await request(app).get("/api/globex/hello");

    expect(res.status).toBe(200);
    expect(res.headers["ratelimit-remaining"]).toBe("99");
    // Date.now is somewhere inside a real 60 s window, so the reset is 1 to 60 seconds away. One
    // request only, so the test can't straddle a window boundary and flake.
    const reset = Number(res.headers["ratelimit-reset"]);
    expect(reset).toBeGreaterThanOrEqual(1);
    expect(reset).toBeLessThanOrEqual(60);
  });
});
