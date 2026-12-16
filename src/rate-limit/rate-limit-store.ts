import type { ClientKey } from "../config/rate-limit-config.js";
import type { LimitName } from "./limit-names.js";

/** Counter key per client key and limit. Each key has its own budget (spec 001, decision 19). */
export type CounterKey = `client:${ClientKey}:${LimitName}`;

/**
 * The store key for one client's counter of one limit.
 *
 * @example
 * counterKey(client.key, "write"); // "client:globex:write" for the client keyed "globex"
 */
export function counterKey(key: ClientKey, limit: LimitName): CounterKey {
  return `client:${key}:${limit}`;
}

export interface WindowCount {
  /** Requests counted in the window, including this one (increment-then-check). */
  readonly count: number;
  /** Epoch ms at which the window this request was counted in ends. */
  readonly resetAt: number;
}

/**
 * Owned store boundary. Async so a Redis implementation (INCR + PEXPIRE, or a Lua script)
 * can replace the in-memory one without changing callers. The key is a plain string because
 * the store knows nothing about clients.
 */
export interface RateLimitStore {
  increment(key: string, windowMs: number, now: number): Promise<WindowCount>;
}

/**
 * Fixed-window counters held in process memory (spec 001, decision 4).
 *
 * @example
 * await new MemoryFixedWindowStore().increment("client:acme:all", 60_000, Date.now());
 */
export class MemoryFixedWindowStore implements RateLimitStore {
  // Bounded by the counter keys (client keys × limits), so there is no eviction.
  readonly #windows = new Map<string, { windowStart: number; count: number }>();

  /**
   * Async so any error reaches the caller as a rejection, which the middleware's fail-open path
   * handles (spec 001, "Store failure"). Synchronous inside, with no await between the read and
   * the write, so each call is atomic on Node's single thread.
   */
  // eslint-disable-next-line @typescript-eslint/require-await -- the RateLimitStore contract is async; the in-memory store has nothing to await
  async increment(key: string, windowMs: number, now: number): Promise<WindowCount> {
    return this.#count(key, windowMs, now);
  }

  #count(key: string, windowMs: number, now: number): WindowCount {
    const alignedStart = Math.floor(now / windowMs) * windowMs;
    const entry = this.#windows.get(key);
    if (entry === undefined || alignedStart > entry.windowStart) {
      this.#windows.set(key, { windowStart: alignedStart, count: 1 });
      return { count: 1, resetAt: alignedStart + windowMs };
    }
    // Same window, or the clock moved back: the window never moves backwards (spec 001, decision 13).
    entry.count += 1;
    return { count: entry.count, resetAt: entry.windowStart + windowMs };
  }
}
