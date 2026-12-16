import request from "supertest";
import { describe, expect, it } from "vitest";
import { buildTestApp, sendGets, sendPosts } from "../support/test-app.js";

describe("window boundary", () => {
  it("AC-17: The last millisecond of a window still belongs to it", async () => {
    const { app, clock } = buildTestApp();
    await sendGets(app, "globex", 100);
    clock.set("2026-01-01T00:00:59.999Z");

    const res = await request(app).get("/api/globex/hello");

    expect(res.status).toBe(429);
    expect(res.headers["retry-after"]).toBe("1");
  });

  it("AC-18: A new window starts with fresh counts", async () => {
    const { app, clock } = buildTestApp();
    await sendGets(app, "globex", 100);
    clock.set("2026-01-01T00:01:00.000Z");

    const res = await request(app).get("/api/globex/hello");

    expect(res.status).toBe(200);
    expect(res.headers["ratelimit-remaining"]).toBe("99");
    expect(res.headers["ratelimit-reset"]).toBe("60");
  });

  it("AC-19: Allows up to twice the limit across a window boundary", async () => {
    const { app, clock } = buildTestApp();
    clock.set("2026-01-01T00:00:59Z");
    await sendGets(app, "globex", 100);
    clock.set("2026-01-01T00:01:00Z");

    const responses = await sendGets(app, "globex", 100);

    expect(responses.map((response) => response.status)).toEqual(Array<number>(100).fill(200));
  });
});

describe("concurrency", () => {
  it("AC-20: Parallel writes never exceed the write limit", async () => {
    const { app } = buildTestApp();

    const responses = await Promise.all(
      Array.from({ length: 25 }, () => request(app).post("/api/globex/items").send({ name: "x" })),
    );

    const created = responses.filter((response) => response.status === 201);
    const rejected = responses.filter((response) => response.status === 429);
    expect(created).toHaveLength(20);
    expect(rejected).toHaveLength(5);
    const remaining = created.map((response) => Number(response.headers["ratelimit-remaining"]));
    expect(remaining.sort((a, b) => b - a)).toEqual(Array.from({ length: 20 }, (_, i) => 19 - i));
  });
});

describe("clock skew", () => {
  it("AC-21: A backwards clock jump does not reset quota", async () => {
    const { app, clock } = buildTestApp();
    clock.set("2026-01-01T00:01:10Z");
    await sendPosts(app, "globex", 20);
    clock.set("2026-01-01T00:00:50Z");

    const res = await request(app).post("/api/globex/items").send({ name: "x" });

    expect(res.status).toBe(429);
    expect(res.headers["retry-after"]).toBe("70");
  });
});
