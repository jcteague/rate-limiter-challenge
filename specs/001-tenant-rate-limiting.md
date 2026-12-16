# 001: Tenant rate limiting

- **Status:** Ready
- **Created:** 2026-12-15

## Outcome

API operators can stop one tenant from starving the others: each client gets a per-minute budget set by its tier, premium clients get more headroom, and write requests are capped harder than reads. A client that is limited learns which limit it hit and exactly when to retry, so it can back off without guessing. Limits change by editing a JSON file and restarting, not by changing code.

## Behavior

Every API route is `/api/:clientKey/...`. A request passes through, in order:

1. **Request logger** (`pino-http`), with `/health` excluded from its automatic logging. It gives each request an id and a child logger, `req.log`, that carries it.
2. `express.json()`.
3. **Client resolver** (`resolveClient({ directory })`), mounted once at `/api/:clientKey`:
   1. Reads `req.params.clientKey`.
   2. Looks it up in the `ClientDirectory`. An unknown key ends the request with `403`, logs `client.unknown_key`, and counts nothing.
   3. Stores `{ key, tier }` in `res.locals.client`.
4. **Rate limiter** (`rateLimit({ config, store, now })`; it logs through `req.log`), mounted once after the resolver:
   1. Reads the client through `getResolvedClient(res)`. That getter throws if the resolver did not run: a wiring bug becomes a `500`, never a silent pass-through.
   2. Classifies the method. `POST`, `PUT`, `PATCH` and `DELETE` are **writes**; every other method is a **read**.
   3. Picks the limits that apply from the client's tier: `all` always, plus `write` for writes.
   4. Increments each applicable counter in the store (key `client:<key>:<limit>`), **then** checks it (increment-then-check, as with Redis `INCR`). Rejected requests still use up quota.
   5. If any counter is over its max, responds `429` for the exceeded limit whose window resets last, and logs `rate_limit.rejected`.
   6. Otherwise sets the rate-limit headers and calls `next()`.
5. The route handler.

`/health` is mounted before the resolver and is never limited.

**Algorithm:** fixed window. A window is `windowSeconds` long and aligned to `floor(now / windowMs)`. Each counter stores `{ windowStart, count }`. A counter's window never moves backwards (see Edge cases).

**Limits** (default config, all per client key per 60 s window):

| Tier | `all` (every request) | `write` (writes only) |
| --- | --- | --- |
| standard | 100 | 20 |
| premium | 500 | 100 |

Counters are keyed by **client key**: each key has its own budget. A key names one tenant, and keys are not grouped.

**Store failure:** if `store.increment` rejects, the request **fails open**: it is allowed with no rate-limit headers, and `rate_limit.store_error` is logged. The in-memory store can't fail today, but a future shared store can, and the middleware must already handle it.

## Interface

### HTTP

| Method | Path | Status codes | Headers set |
| --- | --- | --- | --- |
| GET | `/health` | 200 | none |
| GET | `/api/:clientKey/hello` | 200, 403, 429 | rate-limit headers on 200 and 429 |
| POST | `/api/:clientKey/items` | 201, 403, 429 | rate-limit headers on 201 and 429 |
| PUT | `/api/:clientKey/items/:id` | 200, 403, 429 | rate-limit headers on 200 and 429 |
| DELETE | `/api/:clientKey/items/:id` | 204, 403, 429 | rate-limit headers on 204 and 429 |

The item routes are stubs with no persistence: they exist so the limiter has reads and writes to work on. The old `GET /api/hello` is removed.

**Rate-limit headers** follow the IETF RateLimit header fields draft (draft-ietf-httpapi-ratelimit-headers):

- `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` describe the **most constraining** applicable limit, the one with the lowest remaining.
  - `Remaining` is clamped to at least 0.
  - `Reset` is the seconds until that limit's window ends, rounded up and clamped to at least 1.
- `RateLimit-Policy` lists every applicable limit, e.g. `100;w=60;name="all", 20;w=60;name="write"`.
- On `429`, `Retry-After` (RFC 6585, RFC 9110 §10.2.3) equals `RateLimit-Reset`.
- Requests that fail open carry **no** rate-limit headers, so their absence means "not enforced".

Responses:

```jsonc
// GET /api/globex/hello → 200
{ "message": "Hello, globex!" }

// POST /api/globex/items {"name":"x"} → 201 (echo)
{ "name": "x" }

// PUT /api/globex/items/7 {"name":"x"} → 200 (echo)
{ "id": "7", "name": "x" }

// any route with an unknown key → 403
{ "error": "Forbidden", "message": "unknown client key \"nope\"" }

// 429
{
  "error": "Too Many Requests",
  "message": "write limit of 20 requests per 60s exceeded for client globex",
  "limit": { "name": "write", "max": 20, "windowSeconds": 60 },
  "tier": "standard",
  "retryAfterSeconds": 42
}
```

### Config file

`config/rate-limits.json` is read once at startup by `src/server.ts`; `RATE_LIMIT_CONFIG` overrides the path. Changes need a restart.

```json
{
  "windowSeconds": 60,
  "tiers": {
    "standard": { "all": 100, "write": 20 },
    "premium": { "all": 500, "write": 100 }
  },
  "clients": {
    "acme": { "tier": "premium" },
    "globex": { "tier": "standard" },
    "initech": { "tier": "standard" }
  }
}
```

Tier names are free-form: any key under `tiers` is a tier.

### Options

`createApp(options)` receives the raw config object (the parsed JSON, not yet validated) and validates it with `parseRateLimitConfig` before building anything. An invalid config therefore throws from `createApp`. Tests pass config inline, and only `server.ts` touches the filesystem and env.

| Option | Type | Default | Validation (error message includes the bad value) |
| --- | --- | --- | --- |
| `config` | `unknown`: the raw config object, in the config file's shape | required | validated inside `createApp` by `parseRateLimitConfig`; see below |
| `now` | `() => number` | `Date.now` | none |
| `logger` | pino `Logger`, built by `createLogger({ now, destination })` | `createLogger({ now })`, writing JSON lines to stdout | none |
| `store` | `RateLimitStore` | `new MemoryFixedWindowStore()` | none |

`parseRateLimitConfig(input: unknown): RateLimitConfig` validates:

| Field | Rule | Example message |
| --- | --- | --- |
| root, `tiers`, `clients` and each entry | a plain object, as `JSON.parse` produces (not null, an array, a Map or a class instance) | `config must be an object, got null`; `tiers must be an object, got a Map` |
| `windowSeconds` | positive integer | `windowSeconds must be a positive integer, got 0` |
| `tiers` | object with at least one tier | `tiers must define at least one tier, got {}` |
| `tiers.<t>.all`, `tiers.<t>.write` | positive integer | `tiers.standard.write must be a positive integer, got -5` |
| `clients.<k>.tier` | names a key of `tiers` | `clients.acme.tier must be one of "standard", "premium", got "gold"` |

### Owned interfaces

```ts
interface ClientDirectory {
  find(key: string): Promise<ClientRecord | undefined>; // ClientRecord = { key, tier }
}

interface RateLimitStore {
  increment(key: string, windowMs: number, now: number): Promise<{ count: number; resetAt: number }>;
}
```

Logging uses `pino` and `pino-http` directly, with no wrapper interface. pino is the de facto standard Node JSON logger and its `Logger` type is already a narrow, well-typed surface. `createLogger({ now, destination })` in `src/logging/` holds the project's pino settings in one place:

- `formatters.level` writes the level as a label (`"warn"`), not a number.
- `timestamp` writes `"time"` as an ISO 8601 string from the injected `now`, so log times are deterministic in tests.
- `destination` defaults to stdout. Tests pass a `LogCapture` fake that collects the lines.

Both stores are async so a Redis store (`INCR` + `PEXPIRE`, or a Lua script) can replace the in-memory one without changing the middleware. `MemoryFixedWindowStore.increment` has no `await` between read and write, so each call is atomic on Node's single thread.

## Errors and failure modes

- **Invalid configuration:** `createApp` throws the `Error` from `parseRateLimitConfig`, which names the field, the bad value and what was expected (table above). `server.ts` lets it crash the process before it listens.
- **Unknown client key:** `403` with the key in the message, plus a `client.unknown_key` log line. Nothing is counted.
- **Missing client key** (`/api` or `/api/`): never reaches the `/api/:clientKey` mount, so Express returns its default `404` with no rate-limit headers.
- **Malformed JSON body:** `express.json()` responds `400` before the resolver runs. Nothing is counted.
- **Resolver not mounted before the limiter:** `getResolvedClient` throws, and Express returns `500`. This is a programming error, unit-tested on the getter.
- **Store failure:** fail open, with `rate_limit.store_error` logged. The limiter guards against abuse, not billing, so a limiter outage must not become an API outage. While the store is down, nothing is limited. A circuit breaker that falls back to a local in-memory store is deferred (see Out of scope).

## Edge cases

- **Window boundary:** windows are aligned to the minute. `00:00:59.999` is in window N and `00:01:00.000` starts window N+1 with fresh counts. A fixed window allows up to 2× the limit across a boundary. This is accepted and documented, with sliding window named as the upgrade.
- **Concurrent requests:** increments are atomic within one process. 25 parallel writes against a write limit of 20 give exactly 20 successes and 5 rejections. Cross-process races only exist with a shared store and are covered in the README.
- **Missing client key:** a 404 from Express (see Errors).
- **Clock skew:** a counter's window never moves backwards. If `now` falls in a window earlier than the stored one, the request counts against the stored window, and `Reset`/`Retry-After` are computed from the stored window's end, clamped to at least 1. A forward jump starts a new window as normal. Skew between instances matters only with a shared store, and Redis-side time solves it.
- **Store failure:** see Errors.

## Observability

Every log line is one JSON object from pino with `level` (a label), `time` (ISO 8601 from the injected `now`) and `msg`, plus pino's own `pid` and `hostname`.

**Request log (`pino-http`):** one `request completed` line per request, with `req`, `res`, `responseTime` and `reqId`.

- A request the client dropped before the response finished gets pino-http's `request aborted` line instead. Its status is Express's default 200, so the message is the only thing that marks it.

- The level comes from `customLogLevel`: `warn` for 4xx (including 429), `error` for 5xx and `info` otherwise.
- `/health` isn't logged (`autoLogging.ignore`), so load-balancer probes don't flood the log.

**Event lines:** written through `req.log` with an `event` field, so they carry the request's `reqId` too (`quietReqLogger: true` binds only the id, not the whole request).

| Event | Level | Fields |
| --- | --- | --- |
| `rate_limit.rejected` | `warn` | `clientKey`, `tier`, `limit`, `max`, `count`, `retryAfterSeconds` |
| `rate_limit.store_error` | `error` | `clientKey`, `error` (the message) |
| `client.unknown_key` | `warn` | `clientKey` |

Headers: see Interface.

## Out of scope

- Per-route limit overrides (e.g. a stricter login endpoint). Deferred.
- Hot reload of the config file.
- Real authentication. The client key is a spoofable identifier.
- Sliding window, token bucket or cost-weighted requests.
- Limiting by IP or `X-Forwarded-For`.
- Metrics endpoints.
- An error-handling middleware that records a route's thrown error on the request log. Without it, a 5xx `request completed` line carries pino-http's stand-in `err` ("failed with status code 500"), not the real error. The README names it.
- A JSON error response for errors Express handles itself. A malformed JSON body (400) and the 500 when the limiter runs without the resolver get Express's default HTML error page, which includes the stack trace unless `NODE_ENV` is `production`. The README names it.
- Excluding variants of the health check path from the request log. Only the exact URL `/health` is skipped, so `/health?probe=1` and `/health/` are logged. The README names it.
- A circuit breaker around the store that falls back to a local in-memory store after repeated failures. Deferred to a later spec. The README names it as the answer to a persistent store outage.
- A shared store (Redis). The README describes what changes.
- Testing multi-instance behavior; the README documents it.

**Deliverable that isn't tested:** `README.md`, written for a reader at 11pm who can't ask questions. It covers:

- how to run it and the config format
- the request flow (resolver → limiter → route)
- the decisions below
- **Known failure modes:**
  - a process restart wipes the counters
  - horizontal scaling: N instances give N× the effective limit
  - memory growth, bounded today by the 403 on unknown keys, and what would unbound it
  - the fixed-window 2× burst
  - client keys in URLs are spoofable and show up in logs
  - config changes need a restart
  - a 5xx request log line doesn't carry the error the route threw (see Out of scope)
  - Express's own errors (a malformed JSON body, a wiring 500) are answered with an HTML page that shows the stack trace outside production (see Out of scope)
  - only the exact URL `/health` is left out of the request log (see Out of scope)
  - what changes with Redis: a shared store, atomic Lua, server-side time, and a circuit breaker with the in-memory store as its fallback

## Decisions

| # | Decision | Reason |
| --- | --- | --- |
| 1 | The client key is a non-secret tenant identifier and always a URL path segment | Consistent API routes. Express extracts it. URLs get logged, so it can't be a secret. |
| 2 | A separate resolver middleware and an owned `ClientDirectory` | The limiter depends on a resolved client, not on how keys are looked up. The directory can become a database later. |
| 3 | Unknown key → 403, nothing counted | Closes the bypass, and bounds counters to (client keys in config × 2), so random keys can't grow memory. |
| 4 | Fixed window, aligned to `windowSeconds` | Simplest, O(1) per counter, exact `Retry-After`, deterministic tests. The 2× boundary burst is documented. |
| 5 | Two limits per tier (`all`, `write`); writes count toward both | Meets the per-client and per-endpoint requirements with one mechanism. |
| 6 | Classification by method only; PATCH counts as a write | Matches the brief. Per-route overrides are deferred. |
| 7 | Increment-then-check; rejected requests consume quota | Atomic, matches Redis `INCR`, and punishes clients that keep hammering. `Retry-After` is unaffected. |
| 8 | A 429 reports the exceeded limit that resets last | Retrying any earlier would fail anyway. |
| 9 | Config in a JSON file; `createApp` takes the raw config and validates it | Adjustable without code changes. File and env access stay in `server.ts`. Validating inside `createApp` makes invalid config observable at the app boundary. |
| 10 | Async owned `RateLimitStore` | A Redis store drops in without changing the middleware. |
| 11 | Fail open on store error | An outage of the limiter must not become an outage of the API. |
| 12 | No circuit breaker in this spec | Keeps the build within budget. It's deferred, and the README covers it. |
| 13 | A counter's window never moves backwards; reset is at least 1 s | A backwards clock jump can't reset quota, and `Retry-After` is never 0 or negative. |
| 14 | IETF draft RateLimit headers that describe the most constraining limit | One clear number for clients. `RateLimit-Policy` lists all the limits. |
| 15 | No rate-limit headers when failing open | Their absence tells the client limiting wasn't enforced. |
| 16 | All scenarios `@integration` | Every behavior is visible in one process. Multi-instance behavior has no shared store to test. |
| 17 | `pino` + `pino-http`, with no wrapper interface; `createLogger` owns the settings | A standard, typed logger. Request logs and `reqId` correlation come for free. Method and path are in the request line, not repeated in each event. |
| 18 | AC-25 runs through `createApp`: invalid config makes it throw | A true integration test with no port. The thrown message is what `server.ts` prints before it exits, so spawning `server.ts` (e2e) would prove nothing more. |
| 19 | Counters are per client key; keys are not grouped into orgs | The brief asks for per-client limiting. Grouping keys under an org was never a requirement, and one key per tenant keeps config and counters simple. |

## Acceptance criteria

Fakes: `FakeClock` (an injected `now`), `LogCapture` (a pino destination that collects the parsed JSON lines; "a log line includes" means some line has at least those fields), and `FailingStore`, whose `increment` always rejects with `Error("store unavailable")`.

```gherkin
Feature: Tenant rate limiting

  Background:
    Given the config has windowSeconds 60
    And tier "standard" allows 100 requests ("all") and 20 writes ("write") per window
    And tier "premium" allows 500 requests ("all") and 100 writes ("write") per window
    And client key "acme" has tier "premium"
    And client key "globex" has tier "standard"
    And client key "initech" has tier "standard"
    And the clock reads 2026-01-01T00:00:00Z

  # --- Routing and client resolution ---

  @AC-1 @integration
  Scenario: Health check is never rate limited
    Given client "globex" has made 100 GET requests in the current window
    When a client sends GET /health
    Then the response status is 200
    And the response has no "RateLimit-Limit" header

  @AC-2 @integration
  Scenario: Rejects an unknown client key with 403 and logs it
    When a client sends GET /api/nope/hello
    Then the response status is 403
    And the body is {"error": "Forbidden", "message": "unknown client key \"nope\""}
    And the response has no "RateLimit-Limit" header
    And a log line includes {"level": "warn", "event": "client.unknown_key", "time": "2026-01-01T00:00:00.000Z", "clientKey": "nope"}

  @AC-3 @integration
  Scenario: A request with no client key segment gets 404 without rate-limit headers
    When a client sends GET /api/
    Then the response status is 404
    And the response has no "RateLimit-Limit" header

  # --- Allowed responses and headers ---

  @AC-4 @integration
  Scenario: An allowed read carries headers for the all limit
    When client "globex" sends GET /api/globex/hello
    Then the response status is 200
    And the body is {"message": "Hello, globex!"}
    And the "RateLimit-Limit" header is "100"
    And the "RateLimit-Remaining" header is "99"
    And the "RateLimit-Reset" header is "60"
    And the "RateLimit-Policy" header is "100;w=60;name=\"all\""

  @AC-5 @integration
  Scenario: An allowed write carries headers for the most constraining limit
    When client "globex" sends POST /api/globex/items with body {"name": "x"}
    Then the response status is 201
    And the body is {"name": "x"}
    And the "RateLimit-Limit" header is "20"
    And the "RateLimit-Remaining" header is "19"
    And the "RateLimit-Reset" header is "60"
    And the "RateLimit-Policy" header is "100;w=60;name=\"all\", 20;w=60;name=\"write\""

  @AC-6 @integration
  Scenario Outline: Classifies <method> as a <class>
    When client "globex" sends <method> <path>
    Then the "RateLimit-Policy" header is <policy>

    Examples:
      | method  | path                   | class | policy                                           |
      | GET     | /api/globex/hello      | read  | "100;w=60;name=\"all\""                          |
      | HEAD    | /api/globex/hello      | read  | "100;w=60;name=\"all\""                          |
      | OPTIONS | /api/globex/hello      | read  | "100;w=60;name=\"all\""                          |
      | POST    | /api/globex/items      | write | "100;w=60;name=\"all\", 20;w=60;name=\"write\"" |
      | PUT     | /api/globex/items/7    | write | "100;w=60;name=\"all\", 20;w=60;name=\"write\"" |
      | PATCH   | /api/globex/items/7    | write | "100;w=60;name=\"all\", 20;w=60;name=\"write\"" |
      | DELETE  | /api/globex/items/7    | write | "100;w=60;name=\"all\", 20;w=60;name=\"write\"" |

  # --- Per-tier limits ---

  @AC-7 @integration
  Scenario Outline: Allows the last read within the <tier> all limit
    Given client "<client>" has made <before> GET requests in the current window
    When client "<client>" sends GET /api/<client>/hello
    Then the response status is 200
    And the "RateLimit-Remaining" header is "0"

    Examples:
      | client | tier     | before |
      | globex | standard | 99     |
      | acme   | premium  | 499    |

  @AC-8 @integration
  Scenario Outline: Rejects a read over the <tier> all limit with 429
    Given the clock reads 2026-01-01T00:00:18Z
    And client "<client>" has made <max> GET requests in the current window
    When client "<client>" sends GET /api/<client>/hello
    Then the response status is 429
    And the "Retry-After" header is "42"
    And the "RateLimit-Limit" header is "<max>"
    And the "RateLimit-Remaining" header is "0"
    And the "RateLimit-Reset" header is "42"
    And the body is {"error": "Too Many Requests", "message": "all limit of <max> requests per 60s exceeded for client <client>", "limit": {"name": "all", "max": <max>, "windowSeconds": 60}, "tier": "<tier>", "retryAfterSeconds": 42}

    Examples:
      | client | tier     | max |
      | globex | standard | 100 |
      | acme   | premium  | 500 |

  @AC-9 @integration
  Scenario Outline: Rejects a write over the <tier> write limit with 429
    Given the clock reads 2026-01-01T00:00:18Z
    And client "<client>" has made <max> POST requests in the current window
    When client "<client>" sends DELETE /api/<client>/items/7
    Then the response status is 429
    And the "Retry-After" header is "42"
    And the body is {"error": "Too Many Requests", "message": "write limit of <max> requests per 60s exceeded for client <client>", "limit": {"name": "write", "max": <max>, "windowSeconds": 60}, "tier": "<tier>", "retryAfterSeconds": 42}

    Examples:
      | client | tier     | max |
      | globex | standard | 20  |
      | acme   | premium  | 100 |

  @AC-10 @integration
  Scenario: Reads are still allowed when the write limit is exhausted
    Given client "globex" has made 20 POST requests in the current window
    When client "globex" sends GET /api/globex/hello
    Then the response status is 200
    And the "RateLimit-Limit" header is "100"
    And the "RateLimit-Remaining" header is "79"

  @AC-11 @integration
  Scenario: Writes count toward the all limit
    Given client "globex" has made 15 POST requests and 85 GET requests in the current window
    When client "globex" sends GET /api/globex/hello
    Then the response status is 429
    And the body's "limit" is {"name": "all", "max": 100, "windowSeconds": 60}

  @AC-12 @integration
  Scenario: Rejected requests still consume quota
    Given client "globex" has made 20 POST requests in the current window
    And client "globex" has made 5 more POST requests that were rejected with 429
    When client "globex" sends GET /api/globex/hello
    Then the response status is 200
    And the "RateLimit-Remaining" header is "74"

  @AC-13 @integration
  Scenario: Reports the exceeded limit that resets last when both are exceeded
    Given client "globex" has made 20 POST requests and 80 GET requests in the current window
    When client "globex" sends POST /api/globex/items with body {"name": "x"}
    Then the response status is 429
    And the body's "limit" is {"name": "write", "max": 20, "windowSeconds": 60}

  @AC-14 @integration
  Scenario: Limits come from config, not code
    Given tier "standard" is configured to allow 3 requests ("all") and 1 write ("write") per window
    And client "globex" has made 3 GET requests in the current window
    When client "globex" sends GET /api/globex/hello
    Then the response status is 429
    And the "RateLimit-Limit" header is "3"

  # --- Isolation ---

  @AC-15 @integration
  Scenario: One client exhausting its limit does not affect another client
    Given client "globex" has made 100 GET requests in the current window
    When client "acme" sends GET /api/acme/hello
    Then the response status is 200
    And the "RateLimit-Remaining" header is "499"

  @AC-16 @integration
  Scenario: Client keys on the same tier have separate budgets
    Given client "globex" has made 100 GET requests in the current window
    When client "initech" sends GET /api/initech/hello
    Then the response status is 200
    And the "RateLimit-Remaining" header is "99"

  # --- Window boundary ---

  @AC-17 @integration
  Scenario: The last millisecond of a window still belongs to it
    Given client "globex" has made 100 GET requests in the current window
    And the clock reads 2026-01-01T00:00:59.999Z
    When client "globex" sends GET /api/globex/hello
    Then the response status is 429
    And the "Retry-After" header is "1"

  @AC-18 @integration
  Scenario: A new window starts with fresh counts
    Given client "globex" has made 100 GET requests in the current window
    And the clock reads 2026-01-01T00:01:00.000Z
    When client "globex" sends GET /api/globex/hello
    Then the response status is 200
    And the "RateLimit-Remaining" header is "99"
    And the "RateLimit-Reset" header is "60"

  @AC-19 @integration
  Scenario: Allows up to twice the limit across a window boundary
    Given the clock reads 2026-01-01T00:00:59Z
    And client "globex" has made 100 GET requests in the current window
    And the clock reads 2026-01-01T00:01:00Z
    When client "globex" sends 100 GET requests to /api/globex/hello
    Then all 100 responses have status 200

  # --- Concurrency ---

  @AC-20 @integration
  Scenario: Parallel writes never exceed the write limit
    When client "globex" sends 25 POST requests to /api/globex/items in parallel
    Then exactly 20 responses have status 201
    And exactly 5 responses have status 429
    And the "RateLimit-Remaining" headers of the 201 responses are exactly 19, 18, ..., 0, each once

  # --- Clock skew ---

  @AC-21 @integration
  Scenario: A backwards clock jump does not reset quota
    Given the clock reads 2026-01-01T00:01:10Z
    And client "globex" has made 20 POST requests in the current window
    And the clock moves back to 2026-01-01T00:00:50Z
    When client "globex" sends POST /api/globex/items with body {"name": "x"}
    Then the response status is 429
    And the "Retry-After" header is "70"

  # --- Logging ---

  @AC-22 @integration
  Scenario: Logs each rejection as structured JSON
    Given the clock reads 2026-01-01T00:00:18Z
    And client "globex" has made 20 POST requests in the current window
    When client "globex" sends POST /api/globex/items with body {"name": "x"}
    Then a log line includes {"level": "warn", "event": "rate_limit.rejected", "time": "2026-01-01T00:00:18.000Z", "clientKey": "globex", "tier": "standard", "limit": "write", "max": 20, "count": 21, "retryAfterSeconds": 42}
    And that line has the same "reqId" as a "request completed" line that includes {"level": "warn", "res": {"statusCode": 429}}

  @AC-23 @integration
  Scenario: Logs every API request but not health checks
    When client "globex" sends GET /api/globex/hello
    And a client sends GET /health
    Then exactly one log line has msg "request completed"
    And that line includes {"level": "info", "req": {"method": "GET", "url": "/api/globex/hello"}, "res": {"statusCode": 200}}

  # --- Store failure ---

  @AC-24 @integration
  Scenario: Fails open when the store errors
    Given the store rejects every call with "store unavailable"
    When client "globex" sends GET /api/globex/hello
    Then the response status is 200
    And the response has no "RateLimit-Limit" header
    And a log line includes {"level": "error", "event": "rate_limit.store_error", "time": "2026-01-01T00:00:00.000Z", "clientKey": "globex", "error": "store unavailable"}

  # --- Config validation ---

  @AC-25 @integration
  Scenario Outline: Rejects invalid config with a message naming the bad value
    createApp validates its config before building the app, so the thrown message is the observable outcome; server.ts exits with it before listening.
    Given a valid config where <field> is set to <value>
    When createApp is called with that config
    Then createApp throws an Error with message <message>

    Examples:
      | field                | value     | message                                                                    |
      | the whole config     | null      | "config must be an object, got null"                                       |
      | windowSeconds        | 0         | "windowSeconds must be a positive integer, got 0"                          |
      | tiers                | {}        | "tiers must define at least one tier, got {}"                              |
      | tiers.standard.write | -5        | "tiers.standard.write must be a positive integer, got -5"                  |
      | clients.acme         | "premium" | "clients.acme must be an object, got \"premium\""                          |
      | clients.acme.tier    | "gold"    | "clients.acme.tier must be one of \"standard\", \"premium\", got \"gold\"" |
```

## Open questions

- None
