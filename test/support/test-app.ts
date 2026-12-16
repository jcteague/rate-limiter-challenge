import { once } from "node:events";
import { Agent as KeepAliveAgent } from "node:http";
import type { Express } from "express";
import request, { type Agent, type Response, type Test } from "supertest";
import { createApp } from "../../src/app.js";
import type { RateLimitConfigFile } from "../../src/config/rate-limit-config.js";
import type { RateLimitStore } from "../../src/rate-limit/rate-limit-store.js";
import type { FakeClock } from "../fakes/fake-clock.js";
import type { LogCapture } from "../fakes/log-capture.js";
import { createCapturedLogger } from "./captured-logger.js";
import { TEST_CONFIG_FILE } from "./test-config.js";

export interface TestApp {
  readonly app: Express;
  readonly clock: FakeClock;
  readonly logs: LogCapture;
}

export interface TestAppOptions {
  readonly config?: RateLimitConfigFile;
  readonly store?: RateLimitStore;
}

/**
 * The app as the spec's Background describes it: the clock at 2026-01-01T00:00:00Z, shared by the
 * limiter and the logger, and every log line captured. The config goes to createApp raw, in the
 * file's shape, so every test exercises the real parser (design §5).
 *
 * @example
 * const { app, clock, logs } = buildTestApp({ store: new FailingStore() });
 */
export function buildTestApp(options: TestAppOptions = {}): TestApp {
  const { clock, logs, logger } = createCapturedLogger("2026-01-01T00:00:00Z");
  const { config = TEST_CONFIG_FILE, store } = options;
  const app = createApp({ config, now: clock.now, logger, store });
  return { app, clock, logs };
}

/**
 * Sends `count` requests one after another, so "has made N requests" sets up state through HTTP.
 * One server and one keep-alive connection serve them all: a server and socket per request leaves
 * thousands of sockets in TIME_WAIT, and repeated runs (the mutation sweep) then run out of local
 * ports with EADDRNOTAVAIL.
 *
 * @example
 * await sendRequests(app, 20, (agent) => agent.delete("/api/globex/items/7"));
 */
export async function sendRequests(
  app: Express,
  count: number,
  send: (agent: Agent) => Test,
): Promise<Response[]> {
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const connection = new KeepAliveAgent({ keepAlive: true, maxSockets: 1 });
  try {
    const responses: Response[] = [];
    for (let sent = 0; sent < count; sent++) {
      responses.push(await send(request(server)).agent(connection));
    }
    return responses;
  } finally {
    connection.destroy();
    server.close();
    await once(server, "close");
  }
}

/** "Client <key> has made <count> GET requests in the current window." */
export function sendGets(app: Express, clientKey: string, count: number): Promise<Response[]> {
  return sendRequests(app, count, (agent) => agent.get(`/api/${clientKey}/hello`));
}

/** "Client <key> has made <count> POST requests in the current window." */
export function sendPosts(app: Express, clientKey: string, count: number): Promise<Response[]> {
  return sendRequests(app, count, (agent) =>
    agent.post(`/api/${clientKey}/items`).send({ name: "x" }),
  );
}
