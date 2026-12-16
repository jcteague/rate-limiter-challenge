import request from "supertest";
import { describe, expect, it } from "vitest";
import { buildTestApp, sendGets, sendPosts } from "../support/test-app.js";
import { TEST_CONFIG_FILE } from "../support/test-config.js";

const TIER_ROWS = [
  { client: "globex", tier: "standard", all: 100, write: 20 },
  { client: "acme", tier: "premium", all: 500, write: 100 },
] as const;

/** The 429 body the spec gives for a limit hit at 00:00:18, 42 s before the window ends. */
function tooManyRequestsBody(row: (typeof TIER_ROWS)[number], limit: "all" | "write") {
  const max = row[limit];
  return {
    error: "Too Many Requests",
    message: `${limit} limit of ${String(max)} requests per 60s exceeded for client ${row.client}`,
    limit: { name: limit, max, windowSeconds: 60 },
    tier: row.tier,
    retryAfterSeconds: 42,
  };
}

describe("per-tier limits", () => {
  it("AC-7: Allows the last read within the <tier> all limit", async () => {
    for (const { client, tier, all } of TIER_ROWS) {
      const { app } = buildTestApp();
      await sendGets(app, client, all - 1);

      const res = await request(app).get(`/api/${client}/hello`);

      expect(res.status, tier).toBe(200);
      expect(res.headers["ratelimit-remaining"], tier).toBe("0");
    }
  });

  it("AC-8: Rejects a read over the <tier> all limit with 429", async () => {
    for (const row of TIER_ROWS) {
      const { app, clock } = buildTestApp();
      clock.set("2026-01-01T00:00:18Z");
      await sendGets(app, row.client, row.all);

      const res = await request(app).get(`/api/${row.client}/hello`);

      expect(res.status, row.tier).toBe(429);
      expect(res.headers, row.tier).toMatchObject({
        "retry-after": "42",
        "ratelimit-limit": String(row.all),
        "ratelimit-remaining": "0",
        "ratelimit-reset": "42",
      });
      expect(res.body, row.tier).toEqual(tooManyRequestsBody(row, "all"));
    }
  });

  it("AC-9: Rejects a write over the <tier> write limit with 429", async () => {
    for (const row of TIER_ROWS) {
      const { app, clock } = buildTestApp();
      clock.set("2026-01-01T00:00:18Z");
      await sendPosts(app, row.client, row.write);

      const res = await request(app).delete(`/api/${row.client}/items/7`);

      expect(res.status, row.tier).toBe(429);
      expect(res.headers["retry-after"], row.tier).toBe("42");
      expect(res.body, row.tier).toEqual(tooManyRequestsBody(row, "write"));
    }
  });

  it("AC-10: Reads are still allowed when the write limit is exhausted", async () => {
    const { app } = buildTestApp();
    await sendPosts(app, "globex", 20);

    const res = await request(app).get("/api/globex/hello");

    expect(res.status).toBe(200);
    expect(res.headers["ratelimit-limit"]).toBe("100");
    expect(res.headers["ratelimit-remaining"]).toBe("79");
  });

  it("AC-11: Writes count toward the all limit", async () => {
    const { app } = buildTestApp();
    await sendPosts(app, "globex", 15);
    await sendGets(app, "globex", 85);

    const res = await request(app).get("/api/globex/hello");

    expect(res.status).toBe(429);
    expect(res.body).toHaveProperty("limit", { name: "all", max: 100, windowSeconds: 60 });
  });

  it("AC-12: Rejected requests still consume quota", async () => {
    const { app } = buildTestApp();
    await sendPosts(app, "globex", 20);
    const rejected = await sendPosts(app, "globex", 5);

    const res = await request(app).get("/api/globex/hello");

    expect(rejected.map((response) => response.status)).toEqual([429, 429, 429, 429, 429]);
    expect(res.status).toBe(200);
    expect(res.headers["ratelimit-remaining"]).toBe("74");
  });

  it("AC-13: Reports the exceeded limit that resets last when both are exceeded", async () => {
    const { app } = buildTestApp();
    await sendPosts(app, "globex", 20);
    await sendGets(app, "globex", 80);

    const res = await request(app).post("/api/globex/items").send({ name: "x" });

    expect(res.status).toBe(429);
    expect(res.body).toHaveProperty("limit", { name: "write", max: 20, windowSeconds: 60 });
  });

  it("AC-14: Limits come from config, not code", async () => {
    const config = {
      ...TEST_CONFIG_FILE,
      tiers: { ...TEST_CONFIG_FILE.tiers, standard: { all: 3, write: 1 } },
    };
    const { app } = buildTestApp({ config });
    await sendGets(app, "globex", 3);

    const res = await request(app).get("/api/globex/hello");

    expect(res.status).toBe(429);
    expect(res.headers["ratelimit-limit"]).toBe("3");
  });
});

describe("client isolation", () => {
  it("AC-15: One client exhausting its limit does not affect another client", async () => {
    const { app } = buildTestApp();
    await sendGets(app, "globex", 100);

    const res = await request(app).get("/api/acme/hello");

    expect(res.status).toBe(200);
    expect(res.headers["ratelimit-remaining"]).toBe("499");
  });

  it("AC-16: Client keys on the same tier have separate budgets", async () => {
    const { app } = buildTestApp();
    await sendGets(app, "globex", 100);

    const res = await request(app).get("/api/initech/hello");

    expect(res.status).toBe(200);
    expect(res.headers["ratelimit-remaining"]).toBe("99");
  });
});
