import express, { type Response } from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { InMemoryClientDirectory } from "../../src/clients/client-directory.js";
import {
  getResolvedClient,
  resolveClient,
  type ClientLocals,
} from "../../src/clients/resolve-client.js";
import { parseRateLimitConfig } from "../../src/config/rate-limit-config.js";
import { createHttpLogger } from "../../src/logging/http-logger.js";
import { createCapturedLogger } from "../support/captured-logger.js";
import { buildTestApp } from "../support/test-app.js";
import { testClient } from "../support/test-clients.js";
import { TEST_CONFIG_FILE } from "../support/test-config.js";

/**
 * A bare app with the resolver mounted the way createApp mounts it (design §3.9), behind the request
 * logger so req.log exists. The handler after it echoes the client it was given.
 */
function buildResolvingApp() {
  const { logs, logger } = createCapturedLogger("2026-01-01T00:00:00Z");
  const directory = new InMemoryClientDirectory(parseRateLimitConfig(TEST_CONFIG_FILE).clients);
  const app = express();
  app.use(createHttpLogger(logger));
  app.use(
    "/api/:clientKey",
    resolveClient({ directory }),
    (_req, res: Response<unknown, ClientLocals>) => {
      const client = getResolvedClient(res);
      res.json({ key: client.key, tier: client.tier.name });
    },
  );
  return { app, logs };
}

describe("resolveClient", () => {
  it("AC-2: Rejects an unknown client key with 403 and logs it", async () => {
    const { app, logs } = buildTestApp();

    const res = await request(app).get("/api/nope/hello");

    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: "Forbidden", message: 'unknown client key "nope"' });
    expect(res.headers).not.toHaveProperty("ratelimit-limit");
    expect(logs.lines).toContainEqual(
      expect.objectContaining({
        level: "warn",
        event: "client.unknown_key",
        time: "2026-01-01T00:00:00.000Z",
        clientKey: "nope",
      }),
    );
  });

  it("passes a known client on to the next handler in res.locals", async () => {
    const { app } = buildResolvingApp();

    const res = await request(app).get("/api/acme/hello");

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ key: "acme", tier: "premium" });
  });

  it("rejects an unknown client key with 403, naming the key, and stops there", async () => {
    const { app } = buildResolvingApp();

    const res = await request(app).get("/api/nope/hello");

    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: "Forbidden", message: 'unknown client key "nope"' });
  });

  it("logs an unknown key as client.unknown_key through req.log, so the line carries reqId", async () => {
    const { app, logs } = buildResolvingApp();

    await request(app).get("/api/nope/hello");

    const [completed] = logs.withMsg("request completed");
    expect(logs.withEvent("client.unknown_key")).toEqual([
      expect.objectContaining({
        level: "warn",
        time: "2026-01-01T00:00:00.000Z",
        clientKey: "nope",
        reqId: Reflect.get(completed ?? {}, "reqId") as unknown,
      }),
    ]);
  });

  it("logs nothing about a known client key", async () => {
    const { app, logs } = buildResolvingApp();

    await request(app).get("/api/globex/hello");

    expect(logs.withEvent("client.unknown_key")).toEqual([]);
  });
});

describe("getResolvedClient", () => {
  it("returns the client the resolver stored", () => {
    const globex = testClient("globex");

    expect(getResolvedClient({ locals: { client: globex } })).toBe(globex);
  });

  it("throws when the resolver didn't run, so a wiring bug becomes a 500, not a pass-through", () => {
    expect(() => getResolvedClient({ locals: {} })).toThrow(
      new Error("rate limiter requires resolveClient to run first; res.locals.client is undefined"),
    );
  });
});
