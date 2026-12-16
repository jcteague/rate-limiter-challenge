import type { RateLimitStore, WindowCount } from "../../src/rate-limit/rate-limit-store.js";

/**
 * A store whose every increment rejects, for the fail-open path (spec 001, "Store failure"). The
 * reason defaults to the spec's Error("store unavailable"); a test can pass a non-Error reason.
 */
export class FailingStore implements RateLimitStore {
  readonly #reason: unknown;

  constructor(reason: unknown = new Error("store unavailable")) {
    this.#reason = reason;
  }

  increment(): Promise<WindowCount> {
    // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- the reason is whatever the test chose, including a non-Error a third-party client might throw
    return Promise.reject(this.#reason);
  }
}
