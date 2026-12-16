import { once } from "node:events";
import { get } from "node:http";
import express, { Router } from "express";
import fc from "fast-check";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createHttpLogger, requestLogLevel } from "../../src/logging/http-logger.js";
import { createCapturedLogger } from "../support/captured-logger.js";

/**
 * A bare app with the request logger mounted like createApp mounts it (design §3.9): first, with
 * /health and a client-key router behind it. The router strips its mount path from req.url, which is
 * what the URL test guards against (design §8, "pino-http logs the router-stripped req.url").
 */
function buildLoggedApp() {
  const { logs, logger } = createCapturedLogger("2026-01-01T00:00:00Z");
  const app = express();
  app.use(createHttpLogger(logger));
  app.get("/health", (_req, res) => {
    res.json({ status: "ok" });
  });
  const router = Router({ mergeParams: true });
  router.get("/hello", (req, res) => {
    req.log.info({ event: "test.marker" }, "test.marker");
    res.json({ message: "hi" });
  });
  router.get("/boom", () => {
    throw new Error("boom");
  });
  app.use("/api/:clientKey", router);
  return { app, logs };
}

describe("createHttpLogger", () => {
  it("logs one request completed line at info for a 2xx, with the full original URL", async () => {
    const { app, logs } = buildLoggedApp();

    await request(app).get("/api/globex/hello");

    expect(logs.withMsg("request completed")).toEqual([
      expect.objectContaining({
        level: "info",
        time: "2026-01-01T00:00:00.000Z",
        req: expect.objectContaining({ method: "GET", url: "/api/globex/hello" }) as unknown,
        res: expect.objectContaining({ statusCode: 200 }) as unknown,
        responseTime: expect.any(Number) as unknown,
        reqId: expect.anything() as unknown,
      }),
    ]);
  });

  it("does not log GET /health", async () => {
    const { app, logs } = buildLoggedApp();

    await request(app).get("/health");

    expect(logs.withMsg("request completed")).toEqual([]);
  });

  it("logs a 4xx at warn", async () => {
    const { app, logs } = buildLoggedApp();

    await request(app).get("/api/globex/missing");

    expect(logs.withMsg("request completed")).toEqual([
      expect.objectContaining({
        level: "warn",
        res: expect.objectContaining({ statusCode: 404 }) as unknown,
      }),
    ]);
  });

  it("logs a 5xx at error", async () => {
    const { app, logs } = buildLoggedApp();

    await request(app).get("/api/globex/boom");

    expect(logs.withMsg("request completed")).toEqual([
      expect.objectContaining({
        level: "error",
        res: expect.objectContaining({ statusCode: 500 }) as unknown,
      }),
    ]);
  });

  it("binds only the request id to req.log, so event lines carry reqId without the whole request", async () => {
    const { app, logs } = buildLoggedApp();

    await request(app).get("/api/globex/hello");

    const [completed] = logs.withMsg("request completed");
    const [marker] = logs.withEvent("test.marker");
    expect(completed).toEqual(expect.objectContaining({ reqId: expect.anything() as unknown }));
    expect(marker).toEqual(
      expect.objectContaining({ reqId: Reflect.get(completed ?? {}, "reqId") as unknown }),
    );
    expect(marker).not.toHaveProperty("req");
  });
});

/**
 * Sends GET /hang over a real socket and destroys it before the app responds, so the request ends
 * aborted. Resolves once the server has seen the response close, by which point pino-http's own close
 * listener, registered before the route's, has written its line.
 */
async function sendAbortedRequest(app: express.Express): Promise<void> {
  const responseClosed = new Promise<void>((resolveClosed) => {
    app.get("/hang", (_req, res) => {
      res.on("close", resolveClosed);
      clientRequest.destroy();
    });
  });
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("expected a TCP address");
  const clientRequest = get({ host: "127.0.0.1", port: address.port, path: "/hang" });
  clientRequest.on("error", () => undefined); // the destroy above surfaces here as ECONNRESET
  await responseClosed;
  server.close();
  await once(server, "close");
}

describe("createHttpLogger, aborted requests", () => {
  it("logs a request the client dropped as request aborted, not as a completed request", async () => {
    const { app, logs } = buildLoggedApp();

    await sendAbortedRequest(app);

    expect(logs.withMsg("request aborted")).toEqual([
      expect.objectContaining({ req: expect.objectContaining({ url: "/hang" }) as unknown }),
    ]);
    expect(logs.withMsg("request completed")).toEqual([]);
  });
});

describe("requestLogLevel", () => {
  it("chooses the level from the status class when there is no error", () => {
    const cases = [
      { statusCode: 200, level: "info" },
      { statusCode: 399, level: "info" },
      { statusCode: 400, level: "warn" },
      { statusCode: 429, level: "warn" },
      { statusCode: 499, level: "warn" },
      { statusCode: 500, level: "error" },
      { statusCode: 599, level: "error" },
    ];
    for (const { statusCode, level } of cases) {
      expect(requestLogLevel(statusCode, undefined), String(statusCode)).toBe(level);
    }
  });

  it("is error for any status when the request ended with an error", () => {
    fc.assert(
      fc.property(fc.integer({ min: 100, max: 599 }), (statusCode) => {
        expect(requestLogLevel(statusCode, new Error("boom"))).toBe("error");
      }),
    );
  });
});
