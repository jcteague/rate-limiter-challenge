import type { Logger } from "pino";
import type { ClientKey, TierName } from "../config/rate-limit-config.js";
import type { LimitName } from "../rate-limit/limit-names.js";

/**
 * Every event line the app writes. One union, so each event's fields are checked at compile time
 * (spec 001, "Observability", event table).
 */
export type LogEvent =
  | {
      readonly event: "rate_limit.rejected";
      readonly clientKey: ClientKey;
      readonly tier: TierName;
      readonly limit: LimitName;
      readonly max: number;
      readonly count: number;
      readonly retryAfterSeconds: number;
    }
  | {
      readonly event: "rate_limit.store_error";
      readonly clientKey: ClientKey;
      readonly error: string;
    }
  | { readonly event: "client.unknown_key"; readonly clientKey: string };

type EventName = LogEvent["event"];

/** Each event's level, from the spec's event table. A mapped type, so a new event must be given one. */
const EVENT_LEVELS: Readonly<Record<EventName, "warn" | "error">> = {
  "rate_limit.rejected": "warn",
  "rate_limit.store_error": "error",
  "client.unknown_key": "warn",
};

/**
 * Writes an event line at the event's level, with msg set to the event name. Pass `req.log`, so the
 * line carries the request's reqId.
 *
 * @example
 * logEvent(req.log, { event: "client.unknown_key", clientKey: "nope" });
 */
export function logEvent(log: Logger, entry: LogEvent): void {
  log[EVENT_LEVELS[entry.event]](entry, entry.event);
}
