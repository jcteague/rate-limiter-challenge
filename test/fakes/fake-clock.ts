/** An injected clock for tests: time moves only when a test moves it (CLAUDE.md, no real timers). */
export class FakeClock {
  #nowMs: number;

  constructor(iso: string) {
    this.#nowMs = Date.parse(iso);
  }

  /** An arrow property, so `clock.now` can be passed directly where `() => number` is expected. */
  readonly now = (): number => this.#nowMs;

  set(iso: string): void {
    this.#nowMs = Date.parse(iso);
  }

  advance(ms: number): void {
    this.#nowMs += ms;
  }
}
