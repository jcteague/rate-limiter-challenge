import { inspect } from "node:util";
import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { requirePositiveInt } from "../../src/config/config-validators.js";
import { createHttpLogger } from "../../src/logging/http-logger.js";
import { rateLimit } from "../../src/rate-limit/rate-limit-middleware.js";
import { MemoryFixedWindowStore } from "../../src/rate-limit/rate-limit-store.js";
import { FailingStore } from "../fakes/failing-store.js";
import { createCapturedLogger } from "../support/captured-logger.js";
import { buildTestApp } from "../support/test-app.js";

describe("rateLimit", () => {
  it("logs a store rejection that isn't an Error as util.inspect renders it, and still fails open", async () => {
    const { app, logs } = buildTestApp({ store: new FailingStore({ code: "ECONNRESET" }) });

    const res = await request(app).get("/api/globex/hello");

    expect(res.status).toBe(200);
    expect(logs.withEvent("rate_limit.store_error")).toEqual([
      expect.objectContaining({ error: "{ code: 'ECONNRESET' }" }),
    ]);
  });

  it("fails open, logging a string, for store rejections JSON.stringify can't render", async () => {
    // Regression: these reached JSON.stringify, which throws on the first two (a 500, not fail open)
    // and returns undefined for the third (a store_error line with no error field).
    const selfReferencing: { self?: unknown } = {};
    selfReferencing.self = selfReferencing;
    const reasons = {
      "self-referencing object": selfReferencing,
      BigInt: 10n,
      Symbol: Symbol("down"),
    };
    for (const [row, reason] of Object.entries(reasons)) {
      const { app, logs } = buildTestApp({ store: new FailingStore(reason) });

      const res = await request(app).get("/api/globex/hello");

      expect(res.status, row).toBe(200);
      expect(logs.withEvent("rate_limit.store_error"), row).toEqual([
        expect.objectContaining({ error: expect.any(String) as unknown }),
      ]);
    }
  });

  it("fails open with a fixed message for a store rejection that throws while being described", async () => {
    // Regression: util.inspect runs an object's own inspect.custom, and an Error's message can be a
    // getter, so describing the rejection could itself throw and turn fail open into a 500.
    const throwingInspect = {
      [inspect.custom]: () => {
        throw new Error("cannot inspect");
      },
    };
    const throwingMessage = Object.defineProperty(new Error(), "message", {
      get: () => {
        throw new Error("cannot read message");
      },
    });
    const reasons = {
      "throwing inspect.custom": throwingInspect,
      "throwing message": throwingMessage,
    };
    for (const [row, reason] of Object.entries(reasons)) {
      const { app, logs } = buildTestApp({ store: new FailingStore(reason) });

      const res = await request(app).get("/api/globex/hello");

      expect(res.status, row).toBe(200);
      expect(logs.withEvent("rate_limit.store_error"), row).toEqual([
        expect.objectContaining({ error: "unprintable store error" }),
      ]);
    }
  });

  it("answers 500 when mounted without resolveClient in front of it, never letting the request through", async () => {
    const { logger } = createCapturedLogger("2026-01-01T00:00:00Z");
    const app = express();
    app.use(createHttpLogger(logger));
    app.use(
      "/api/:clientKey",
      rateLimit({
        windowSeconds: requirePositiveInt(60, "windowSeconds"),
        store: new MemoryFixedWindowStore(),
        now: () => Date.parse("2026-01-01T00:00:00Z"),
      }),
      (_req, res) => {
        res.json({ reached: true });
      },
    );

    const res = await request(app).get("/api/globex/hello");

    expect(res.status).toBe(500);
    expect(res.body).not.toEqual({ reached: true });
  });
});
