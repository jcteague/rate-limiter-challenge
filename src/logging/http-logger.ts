import type { Logger } from "pino";
import { pinoHttp, type HttpLogger } from "pino-http";

/**
 * The request logger: one "request completed" line per request ("request aborted" if the client
 * dropped it), except GET /health, so load-balancer probes don't flood the log. `quietReqLogger`
 * binds only reqId to `req.log`, so event lines carry the id without repeating the request (spec
 * 001, "Observability").
 *
 * @example
 * app.use(createHttpLogger(createLogger({ now: Date.now })));
 */
export function createHttpLogger(logger: Logger): HttpLogger {
  return pinoHttp({
    logger,
    quietReqLogger: true,
    autoLogging: { ignore: (req) => req.url === "/health" },
    customLogLevel: (_req, res, err) => requestLogLevel(res.statusCode, err),
    // pino-http names a 5xx line "request errored"; the spec calls it "request completed", told apart
    // by its error level and err field. A request the client dropped keeps pino-http's "request
    // aborted", because nothing else on that line marks it: Express's status is still the default 200.
    customErrorMessage: () => "request completed",
  });
}

/**
 * The level of a "request completed" line: error for an error or a 5xx, warn for a 4xx (including
 * 429), info otherwise.
 *
 * @example
 * requestLogLevel(429, undefined); // "warn"
 */
export function requestLogLevel(statusCode: number, err: unknown): "info" | "warn" | "error" {
  if (err !== undefined || statusCode >= 500) return "error";
  if (statusCode >= 400) return "warn";
  return "info";
}
