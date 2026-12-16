import { hostname } from "node:os";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { createCapturedLogger } from "../support/captured-logger.js";

const START_ISO = "2026-01-01T00:00:00Z";

describe("createLogger", () => {
  it("writes one JSON line with the level as a label, the injected time in ISO 8601, and msg", () => {
    const { logs, logger } = createCapturedLogger(START_ISO);

    logger.warn({ event: "test.event" }, "hello");

    expect(logs.lines).toEqual([
      {
        level: "warn",
        time: "2026-01-01T00:00:00.000Z",
        pid: process.pid,
        hostname: hostname(),
        event: "test.event",
        msg: "hello",
      },
    ]);
  });

  it("reads the clock when each line is written, not when the logger is built", () => {
    const { clock, logs, logger } = createCapturedLogger(START_ISO);

    clock.advance(18_000);
    logger.info("later");

    expect(logs.lines).toEqual([
      expect.objectContaining({ level: "info", time: "2026-01-01T00:00:18.000Z", msg: "later" }),
    ]);
  });

  it("writes time as the ISO 8601 form of now for any instant", () => {
    const { clock, logs, logger } = createCapturedLogger(START_ISO);

    fc.assert(
      fc.property(
        fc.date({
          min: new Date("1970-01-01T00:00:00Z"),
          max: new Date("9999-12-31T23:59:59Z"),
          noInvalidDate: true,
        }),
        (instant) => {
          clock.set(instant.toISOString());
          logger.info("tick");
          expect(logs.lines.at(-1)).toEqual(
            expect.objectContaining({ time: instant.toISOString() }),
          );
        },
      ),
    );
  });
});
