import type { PositiveInt } from "../config/config-validators.js";
import type { ClientRecord } from "../config/rate-limit-config.js";
import { LIMIT_NAMES, limitsFor, type LimitName, type RequestClass } from "./limit-names.js";
import { counterKey, type RateLimitStore } from "./rate-limit-store.js";

/** One applicable limit after this request was counted. */
export interface LimitUsage {
  readonly name: LimitName;
  readonly max: PositiveInt;
  readonly count: number;
  readonly resetAt: number;
}

/** At least one element, so picking a limit from usages always has a result. */
export type NonEmpty<T> = readonly [T, ...T[]];

/** Discriminated on `kind`, so the middleware's switch is exhaustive. */
export type LimitOutcome =
  | {
      readonly kind: "allowed";
      readonly usages: NonEmpty<LimitUsage>;
      readonly binding: LimitUsage;
    }
  | {
      readonly kind: "rejected";
      readonly usages: NonEmpty<LimitUsage>;
      readonly exceeded: LimitUsage;
    }
  | { readonly kind: "unenforced"; readonly cause: unknown };

export interface EvaluateLimitsInput {
  readonly client: ClientRecord;
  readonly requestClass: RequestClass;
  readonly store: RateLimitStore;
  readonly windowMs: number;
  readonly now: number;
}

/**
 * Counts the request against every limit its class applies to, then decides.
 * @example
 * await evaluateLimits({ client, requestClass: "write", store, windowMs: 60_000, now: Date.now() });
 */
export async function evaluateLimits(input: EvaluateLimitsInput): Promise<LimitOutcome> {
  const { client, requestClass, store, windowMs, now } = input;
  const countUsage = async (name: LimitName): Promise<LimitUsage> => {
    const { count, resetAt } = await store.increment(counterKey(client.key, name), windowMs, now);
    return { name, max: client.tier.limits[name], count, resetAt };
  };
  const [first, ...rest] = limitsFor(requestClass);
  let usages: NonEmpty<LimitUsage>;
  try {
    // Every applicable counter is incremented, even one already exceeded: rejected requests
    // consume quota (spec 001, decision 7).
    usages = await Promise.all([countUsage(first), ...rest.map(countUsage)]);
  } catch (cause) {
    // Fail open (decision 11). This turns a store error into an outcome; it isn't a
    // try/catch that only forwards to next(err).
    return { kind: "unenforced", cause };
  }
  const exceeded = pickExceededLimit(usages);
  if (exceeded !== undefined) return { kind: "rejected", usages, exceeded };
  return { kind: "allowed", usages, binding: pickBindingLimit(usages) };
}

/**
 * The limit with the least remaining.
 * @example pickBindingLimit(usages).name; // "write"
 */
export function pickBindingLimit(usages: NonEmpty<LimitUsage>): LimitUsage {
  return pickHighest(usages, (usage) => usage.count - usage.max);
}

/**
 * The exceeded limit whose window resets last, or undefined when none is exceeded.
 * @example pickExceededLimit(usages)?.name; // "write"
 */
export function pickExceededLimit(usages: NonEmpty<LimitUsage>): LimitUsage | undefined {
  const [first, ...rest] = usages.filter((usage) => usage.count > usage.max);
  if (first === undefined) return undefined;
  // Retrying before the latest reset would fail anyway (decision 8).
  return pickHighest([first, ...rest], (usage) => usage.resetAt);
}

/**
 * The usage with the highest score. A tie goes to the later name in LIMIT_NAMES, the more
 * specific limit, whatever the input order (AC-13 depends on this). A full tie keeps the
 * earlier usage, so the pick is stable.
 */
function pickHighest(
  usages: NonEmpty<LimitUsage>,
  score: (usage: LimitUsage) => number,
): LimitUsage {
  const rank = (usage: LimitUsage): number => LIMIT_NAMES.indexOf(usage.name);
  return usages.reduce((best, usage) => {
    const difference = score(usage) - score(best);
    return difference > 0 || (difference === 0 && rank(usage) > rank(best)) ? usage : best;
  });
}
