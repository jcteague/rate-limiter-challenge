import express, { type Express } from "express";
import type { Logger } from "pino";
import { createApiRouter } from "./api/api-router.js";
import { InMemoryClientDirectory } from "./clients/client-directory.js";
import { resolveClient } from "./clients/resolve-client.js";
import { parseRateLimitConfig } from "./config/rate-limit-config.js";
import { createLogger } from "./logging/create-logger.js";
import { createHttpLogger } from "./logging/http-logger.js";
import { rateLimit } from "./rate-limit/rate-limit-middleware.js";
import { MemoryFixedWindowStore, type RateLimitStore } from "./rate-limit/rate-limit-store.js";

export interface AppOptions {
  /** The raw config, in config/rate-limits.json's shape. createApp validates it. */
  readonly config: unknown;
  /** The clock for rate-limit windows and log times. Defaults to Date.now. */
  readonly now?: () => number;
  /** Defaults to createLogger({ now }), writing JSON lines to stdout. */
  readonly logger?: Logger;
  /** Defaults to a new MemoryFixedWindowStore. */
  readonly store?: RateLimitStore;
}

/**
 * Builds the Express app. Validates the config first, so an invalid config throws here, before any
 * route exists, and server.ts exits with that message (spec 001, AC-25 and decision 18).
 *
 * The mount order is the behavior (spec 001, "Behavior"): /health sits before the resolver so it is
 * never limited, and the limiter sits after the resolver so it always has a client.
 *
 * @example
 * createApp({ config: JSON.parse(readFileSync("config/rate-limits.json", "utf8")) }).listen(3000);
 */
export function createApp(options: AppOptions): Express {
  const config = parseRateLimitConfig(options.config);
  const { now = Date.now, store = new MemoryFixedWindowStore() } = options;
  const logger = options.logger ?? createLogger({ now });
  const app = express();

  app.use(createHttpLogger(logger));
  app.get("/health", (_req, res) => {
    res.json({ status: "ok" });
  });
  app.use(express.json());
  app.use(
    "/api/:clientKey",
    resolveClient({ directory: new InMemoryClientDirectory(config.clients) }),
    rateLimit({ windowSeconds: config.windowSeconds, store, now }),
    createApiRouter(),
  );

  return app;
}
