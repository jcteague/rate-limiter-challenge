import express, { type Express } from "express";
import { parseRateLimitConfig } from "./config/rate-limit-config.js";

export interface AppOptions {
  /** The raw config, in config/rate-limits.json's shape. createApp validates it. */
  readonly config: unknown;
}

/**
 * Builds the Express app. Validates the config first, so an invalid config throws here, before any
 * route exists, and server.ts exits with that message (spec 001, AC-25 and decision 18).
 *
 * @example
 * createApp({ config: JSON.parse(readFileSync("config/rate-limits.json", "utf8")) }).listen(3000);
 */
export function createApp(options: AppOptions): Express {
  // The parsed config is wired into the limiter in design build step 6.
  parseRateLimitConfig(options.config);
  const app = express();

  app.use(express.json());

  app.get("/health", (_req, res) => {
    res.json({ status: "ok" });
  });

  app.get("/api/hello", (_req, res) => {
    res.json({ message: "Hello, world!" });
  });

  return app;
}
