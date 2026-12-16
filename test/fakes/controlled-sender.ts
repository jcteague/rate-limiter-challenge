import type { DemoOptions } from "../../scripts/rate-limit-demo/demo-options.js";
import type { BurstResponse } from "../../scripts/rate-limit-demo/send-burst.js";

/**
 * A request sender whose requests finish only when the test says so, so a test can see how many
 * requests a burst starts before any of them is answered, without timers or sockets.
 */
export class ControlledSender {
  /** The index of every request started so far, in start order. */
  readonly started: number[] = [];
  readonly #pending: (() => void)[] = [];

  readonly send = (_options: DemoOptions, index: number): Promise<BurstResponse> => {
    this.started.push(index);
    return new Promise((resolve) => {
      this.#pending.push(() => {
        resolve({
          index,
          status: 200,
          limit: "1",
          remaining: "0",
          reset: "1",
          retryAfter: undefined,
        });
      });
    });
  };

  /** Answers the oldest unanswered request, then lets the burst run until it waits again. */
  async finishNext(): Promise<void> {
    this.#pending.shift()?.();
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
}
