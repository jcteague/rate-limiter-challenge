import request from "supertest";
import { describe, expect, it } from "vitest";
import { FailingStore } from "../fakes/failing-store.js";
import { buildTestApp, sendPosts } from "../support/test-app.js";

describe("rate-limit logging", () => {
  it("AC-22: Logs each rejection as structured JSON", async () => {
    const { app, clock, logs } = buildTestApp();
    clock.set("2026-01-01T00:00:18Z");
    await sendPosts(app, "globex", 20);

    await request(app).post("/api/globex/items").send({ name: "x" });

    const [rejected, ...others] = logs.withEvent("rate_limit.rejected");
    expect(others).toEqual([]);
    expect(rejected).toEqual(
      expect.objectContaining({
        level: "warn",
        event: "rate_limit.rejected",
        time: "2026-01-01T00:00:18.000Z",
        clientKey: "globex",
        tier: "standard",
        limit: "write",
        max: 20,
        count: 21,
        retryAfterSeconds: 42,
      }),
    );
    expect(logs.withMsg("request completed")).toContainEqual(
      expect.objectContaining({
        level: "warn",
        res: expect.objectContaining({ statusCode: 429 }) as unknown,
        reqId: Reflect.get(rejected ?? {}, "reqId") as unknown,
      }),
    );
  });

  it("AC-24: Fails open when the store errors", async () => {
    const { app, logs } = buildTestApp({ store: new FailingStore() });

    const res = await request(app).get("/api/globex/hello");

    expect(res.status).toBe(200);
    expect(res.headers).not.toHaveProperty("ratelimit-limit");
    expect(logs.lines).toContainEqual(
      expect.objectContaining({
        level: "error",
        event: "rate_limit.store_error",
        time: "2026-01-01T00:00:00.000Z",
        clientKey: "globex",
        error: "store unavailable",
      }),
    );
  });
});
