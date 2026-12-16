import { describe, expect, it } from "vitest";
import { logEvent, type LogEvent } from "../../src/logging/log-events.js";
import { createCapturedLogger } from "../support/captured-logger.js";
import { testClient } from "../support/test-clients.js";

const globex = testClient("globex");
const START_ISO = "2026-01-01T00:00:18Z";

/** The spec's event table (specs/001-tenant-rate-limiting.md, "Observability"): each event and its level. */
const EVENTS: readonly { readonly entry: LogEvent; readonly level: "warn" | "error" }[] = [
  {
    level: "warn",
    entry: {
      event: "rate_limit.rejected",
      clientKey: globex.key,
      tier: globex.tier.name,
      limit: "write",
      max: 20,
      count: 21,
      retryAfterSeconds: 42,
    },
  },
  {
    level: "error",
    entry: { event: "rate_limit.store_error", clientKey: globex.key, error: "store unavailable" },
  },
  { level: "warn", entry: { event: "client.unknown_key", clientKey: "nope" } },
];

describe("logEvent", () => {
  it("writes each event at its level, with its fields and msg set to the event name", () => {
    for (const { entry, level } of EVENTS) {
      const { logs, logger } = createCapturedLogger(START_ISO);

      logEvent(logger, entry);

      expect(logs.withEvent(entry.event), entry.event).toEqual([
        expect.objectContaining({
          ...entry,
          level,
          msg: entry.event,
          time: "2026-01-01T00:00:18.000Z",
        }),
      ]);
    }
  });

  it("keeps the bindings of the logger it is given, so a line written through req.log carries reqId", () => {
    const { logs, logger } = createCapturedLogger(START_ISO);

    logEvent(logger.child({ reqId: 7 }), { event: "client.unknown_key", clientKey: "nope" });

    expect(logs.lines).toEqual([
      expect.objectContaining({ reqId: 7, event: "client.unknown_key" }),
    ]);
  });
});
