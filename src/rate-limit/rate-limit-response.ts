import type { ClientRecord } from "../config/rate-limit-config.js";
import type { LimitUsage, NonEmpty } from "./evaluate-limits.js";
import type { LimitName } from "./limit-names.js";

/** Template literal type: the four IETF draft header names (draft-ietf-httpapi-ratelimit-headers). */
type RateLimitField = "Limit" | "Remaining" | "Reset" | "Policy";
export type RateLimitHeaderName = `RateLimit-${RateLimitField}`;
export type RateLimitHeaders = Readonly<Record<RateLimitHeaderName, string>>;

export interface TooManyRequestsBody {
  readonly error: "Too Many Requests";
  readonly message: string;
  readonly limit: {
    readonly name: LimitName;
    readonly max: number;
    readonly windowSeconds: number;
  };
  readonly tier: string;
  readonly retryAfterSeconds: number;
}

export interface RateLimitResponseInput {
  readonly usages: NonEmpty<LimitUsage>;
  /** The binding limit when allowed, the exceeded limit when rejected. */
  readonly reported: LimitUsage;
  readonly windowSeconds: number;
  readonly now: number;
}

/**
 * Seconds until resetAt, rounded up and at least 1 (spec 001, decision 13).
 * @example secondsUntil(Date.parse("2026-01-01T00:01:00Z"), Date.parse("2026-01-01T00:00:18Z")); // 42
 */
export function secondsUntil(resetAt: number, now: number): number {
  return Math.max(1, Math.ceil((resetAt - now) / 1000));
}

/**
 * The IETF draft RateLimit headers for the reported limit, plus every applicable limit's policy.
 * @example buildRateLimitHeaders({ usages, reported, windowSeconds: 60, now })["RateLimit-Limit"]; // "20"
 */
export function buildRateLimitHeaders(input: RateLimitResponseInput): RateLimitHeaders {
  const { usages, reported, windowSeconds, now } = input;
  return {
    "RateLimit-Limit": String(reported.max),
    "RateLimit-Remaining": String(Math.max(0, reported.max - reported.count)),
    "RateLimit-Reset": String(secondsUntil(reported.resetAt, now)),
    "RateLimit-Policy": usages
      .map((usage) => `${usage.max};w=${windowSeconds};name="${usage.name}"`)
      .join(", "),
  };
}

/**
 * The 429 body: which limit was hit, the client's tier, and when to retry.
 * @example buildTooManyRequestsBody({ usages, reported, windowSeconds: 60, now, client }).limit.name; // "write"
 */
export function buildTooManyRequestsBody(
  input: RateLimitResponseInput & { readonly client: ClientRecord },
): TooManyRequestsBody {
  const { reported, windowSeconds, now, client } = input;
  const { name, max } = reported;
  return {
    error: "Too Many Requests",
    message: `${name} limit of ${max} requests per ${windowSeconds}s exceeded for client ${client.key}`,
    limit: { name, max, windowSeconds },
    tier: client.tier.name,
    retryAfterSeconds: secondsUntil(reported.resetAt, now),
  };
}
