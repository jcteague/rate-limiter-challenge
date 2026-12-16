import { pino, type DestinationStream, type Logger } from "pino";

export interface CreateLoggerOptions {
  /** The injected clock, so log times are deterministic in tests. */
  readonly now: () => number;
  /** Where JSON lines go. Defaults to stdout. */
  readonly destination?: DestinationStream;
}

/**
 * Builds the project's pino logger: one JSON object per line, the level as a label ("warn") and
 * "time" in ISO 8601 from the injected clock (spec 001, "Observability").
 *
 * @example
 * const logger = createLogger({ now: Date.now });
 * logger.info("listening"); // {"level":"info","time":"2026-01-01T00:00:00.000Z",...,"msg":"listening"}
 */
export function createLogger(options: CreateLoggerOptions): Logger {
  const { now, destination } = options;
  return pino(
    {
      formatters: { level: (label) => ({ level: label }) },
      timestamp: () => `,"time":"${new Date(now()).toISOString()}"`,
    },
    destination,
  );
}
