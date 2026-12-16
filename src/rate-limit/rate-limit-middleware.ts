import { inspect } from "node:util";
import type { RequestHandler, Response } from "express";
import type { Logger } from "pino";
import type { ParsedQs } from "qs";
import {
  getResolvedClient,
  type ClientKeyParams,
  type ClientLocals,
} from "../clients/resolve-client.js";
import type { PositiveInt } from "../config/config-validators.js";
import type { ClientRecord } from "../config/rate-limit-config.js";
import { logEvent } from "../logging/log-events.js";
import { evaluateLimits, type LimitOutcome } from "./evaluate-limits.js";
import { classifyMethod } from "./limit-names.js";
import { buildRateLimitHeaders, buildTooManyRequestsBody } from "./rate-limit-response.js";
import type { RateLimitStore } from "./rate-limit-store.js";

export interface RateLimitOptions {
  readonly windowSeconds: PositiveInt;
  readonly store: RateLimitStore;
  readonly now: () => number;
}

type RejectedOutcome = Extract<LimitOutcome, { readonly kind: "rejected" }>;

/** What one request's response needs, so the 429 path takes one argument instead of five. */
interface Rejection {
  readonly res: Response<unknown, ClientLocals>;
  readonly log: Logger;
  readonly client: ClientRecord;
  readonly outcome: RejectedOutcome;
  readonly windowSeconds: number;
  readonly now: number;
}

/**
 * Middleware that counts each request against its client's tier limits, then lets it through with
 * IETF draft RateLimit headers or answers 429 (spec 001, "Behavior", step 4). Mount it after
 * resolveClient: without a resolved client it throws, so a wiring bug is a 500, not a free pass.
 *
 * @example
 * app.use("/api/:clientKey", resolveClient({ directory }), rateLimit({ windowSeconds, store, now }), router);
 */
export function rateLimit(
  options: RateLimitOptions,
): RequestHandler<ClientKeyParams, unknown, unknown, ParsedQs, ClientLocals> {
  const { windowSeconds, store, now } = options;
  const windowMs = windowSeconds * 1000;
  return async (req, res, next) => {
    const client = getResolvedClient(res);
    const at = now();
    const requestClass = classifyMethod(req.method);
    const outcome = await evaluateLimits({ client, requestClass, store, windowMs, now: at });
    if (outcome.kind === "unenforced") {
      // Fail open with no headers, so their absence tells the client nothing was enforced
      // (spec 001, decisions 11 and 15).
      const error = describeStoreError(outcome.cause);
      logEvent(req.log, { event: "rate_limit.store_error", clientKey: client.key, error });
      next();
      return;
    }
    if (outcome.kind === "rejected") {
      reject({ res, log: req.log, client, outcome, windowSeconds, now: at });
      return;
    }
    // Narrowed to "allowed": a new outcome kind fails to compile here, with no unreachable branch.
    const { usages, binding } = outcome;
    res.set(buildRateLimitHeaders({ usages, reported: binding, windowSeconds, now: at }));
    next();
  };
}

/** Answers 429 for the exceeded limit that resets last, and logs the rejection. */
function reject(rejection: Rejection): void {
  const { res, log, client, outcome, windowSeconds, now } = rejection;
  const { usages, exceeded } = outcome;
  const responseInput = { usages, reported: exceeded, windowSeconds, now };
  const headers = buildRateLimitHeaders(responseInput);
  const body = buildTooManyRequestsBody({ ...responseInput, client });
  logEvent(log, {
    event: "rate_limit.rejected",
    clientKey: client.key,
    tier: client.tier.name,
    limit: exceeded.name,
    max: exceeded.max,
    count: exceeded.count,
    retryAfterSeconds: body.retryAfterSeconds,
  });
  // Retry-After (RFC 6585, RFC 9110 §10.2.3) equals RateLimit-Reset.
  res.set(headers).set("Retry-After", headers["RateLimit-Reset"]).status(429).json(body);
}

/**
 * The store_error line's text. A store may reject with anything, so a non-Error goes through
 * util.inspect: JSON.stringify throws on a BigInt or a cycle. Describing can still throw (a custom
 * inspect method, a message getter), so a fixed text stands in rather than turn fail open into a
 * 500 (code review of spec 001, step 6).
 */
function describeStoreError(cause: unknown): string {
  try {
    return cause instanceof Error ? cause.message : inspect(cause);
  } catch {
    return "unprintable store error";
  }
}
