import type { Logger } from "pino";
import { createLogger } from "../../src/logging/create-logger.js";
import { FakeClock } from "../fakes/fake-clock.js";
import { LogCapture } from "../fakes/log-capture.js";

export interface CapturedLogger {
  readonly clock: FakeClock;
  readonly logs: LogCapture;
  readonly logger: Logger;
}

/**
 * The project's logger wired to a FakeClock and a LogCapture, so tests control each line's time and
 * read back every line written.
 *
 * @example
 * const { logs, logger } = createCapturedLogger("2026-01-01T00:00:00Z");
 * logger.info("hello"); // logs.lines[0] has time "2026-01-01T00:00:00.000Z"
 */
export function createCapturedLogger(startIso: string): CapturedLogger {
  const clock = new FakeClock(startIso);
  const logs = new LogCapture();
  return { clock, logs, logger: createLogger({ now: clock.now, destination: logs }) };
}
