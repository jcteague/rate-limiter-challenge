import type { RateLimitStore, WindowCount } from "../../src/rate-limit/rate-limit-store.js";

/** A store whose every increment rejects, for the fail-open path (spec 001, "Store failure"). */
export class FailingStore implements RateLimitStore {
  increment(): Promise<WindowCount> {
    return Promise.reject(new Error("store unavailable"));
  }
}
