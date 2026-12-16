# Design 001: Tenant rate limiting

- **Spec:** [`specs/001-tenant-rate-limiting.md`](./001-tenant-rate-limiting.md). The spec is the contract. If this document disagrees with it, the spec wins.
- **Created:** 2026-12-15
- **Purpose:** enough detail to implement spec 001 test-first without making further design decisions.

## 1. Overview

```mermaid
flowchart LR
  subgraph server.ts
    F[config/rate-limits.json]
  end
  F -->|raw config| A[createApp]
  A -->|validate| P[parseRateLimitConfig]
  A --> L[httpLogger<br/>pino-http]
  L --> H[GET /health]
  L --> J[express.json]
  J --> R[resolveClient]
  R -->|ClientDirectory.find| D[(InMemoryClientDirectory)]
  R -->|res.locals.client| M[rateLimit]
  M -->|evaluateLimits| E[evaluate-limits]
  E -->|increment| S[(MemoryFixedWindowStore)]
  M -->|headers / 429 body| X[rate-limit-response]
  M --> API[apiRouter<br/>hello, items]
```

Each box owns one responsibility, and each third-party dependency sits at the edge:

- Express is used only in the middleware, router and app modules.
- pino is used only in the logging module, plus `req.log` call sites.
- The fixed-window algorithm lives only in the store.
- Decisions are pure functions over store results, so most rules can be unit-tested without HTTP.

## 2. Module layout

All files are new unless marked. Line budgets are estimates of code lines, against CLAUDE.md's 200-line aim per file.

| File                                      | Responsibility                                                            | Exports                                                                                 | ~Lines |
| ----------------------------------------- | ------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- | ------ |
| `src/shared/brand.ts`                     | A nominal-typing helper                                                   | `Brand`                                                                                 | 5      |
| `src/config/rate-limit-config.ts`         | Config types and `parseRateLimitConfig` (orchestration)                   | types (§3.1), `parseRateLimitConfig`                                                    | 70     |
| `src/config/config-validators.ts`         | Field-level validators and value formatting for error messages            | `requireObject`, `requirePositiveInt`, `requireNonEmptyString`, `describeValue`         | 50     |
| `src/clients/client-directory.ts`         | Looks up a client key                                                     | `ClientDirectory`, `InMemoryClientDirectory`                                            | 20     |
| `src/clients/resolve-client.ts`           | Middleware: client key → `res.locals.client`, or 403                      | `resolveClient`, `getResolvedClient`, `ClientLocals`, `ClientKeyParams`                 | 45     |
| `src/rate-limit/limit-names.ts`           | Limit names and read/write classification                                 | `LIMIT_NAMES`, `LimitName`, `RequestClass`, `classifyMethod`, `limitsFor`               | 30     |
| `src/rate-limit/rate-limit-store.ts`      | The store interface and the fixed-window in-memory store                  | `RateLimitStore`, `WindowCount`, `MemoryFixedWindowStore`, `counterKey`                 | 45     |
| `src/rate-limit/evaluate-limits.ts`       | Increment-then-check across applicable limits; choose the reported limits | `evaluateLimits`, `LimitOutcome`, `LimitUsage`, `pickBindingLimit`, `pickExceededLimit` | 75     |
| `src/rate-limit/rate-limit-response.ts`   | Header values and the 429 body                                            | `buildRateLimitHeaders`, `buildTooManyRequestsBody`, `secondsUntil`, `RateLimitHeaders` | 50     |
| `src/rate-limit/rate-limit-middleware.ts` | Middleware: wires store, evaluation, response and logging                 | `rateLimit`, `RateLimitOptions`                                                         | 50     |
| `src/logging/create-logger.ts`            | The project's pino settings                                               | `createLogger`, `CreateLoggerOptions`                                                   | 25     |
| `src/logging/http-logger.ts`              | pino-http settings                                                        | `createHttpLogger`, `requestLogLevel`                                                   | 30     |
| `src/logging/log-events.ts`               | Typed event lines and their levels                                        | `LogEvent`, `logEvent`                                                                  | 30     |
| `src/api/api-router.ts`                   | Stub hello and item routes                                                | `createApiRouter`                                                                       | 30     |
| `src/app.ts` (changed)                    | Builds the app from options                                               | `createApp`, `AppOptions`                                                               | 35     |
| `src/server.ts` (changed)                 | Reads env and the config file, passes the raw config to `createApp`, listens | none                                                                                    | 15     |
| `config/rate-limits.json`                 | Default config (spec "Config file")                                       | none                                                                                    | none   |
| `README.md`                               | The 11pm reader's guide (spec "Out of scope" lists its contents)          | none                                                                                    | none   |

Tests:

| File                                                                                                                        | Contents                                                                                     |
| --------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| `test/fakes/fake-clock.ts`                                                                                                  | `FakeClock`                                                                                  |
| `test/fakes/log-capture.ts`                                                                                                 | `LogCapture`                                                                                 |
| `test/fakes/failing-store.ts`                                                                                               | `FailingStore`                                                                               |
| `test/support/test-config.ts`                                                                                               | `TEST_CONFIG_FILE`, the spec's Background config in file shape, and `testConfig(overrides?)` |
| `test/support/test-app.ts`                                                                                                  | `buildTestApp()` and `sendRequests()`                                                        |
| `test/app.test.ts` (changed)                                                                                                | AC-1, AC-3, AC-23, AC-25                                                                            |
| `test/clients/resolve-client.test.ts`                                                                                       | AC-2, plus unit tests for `getResolvedClient` and `InMemoryClientDirectory`                  |
| `test/rate-limit/rate-limit-headers.test.ts`                                                                                | AC-4, AC-5, AC-6                                                                             |
| `test/rate-limit/tier-limits.test.ts`                                                                                       | AC-7 to AC-16                                                                                |
| `test/rate-limit/window-timing.test.ts`                                                                                     | AC-17 to AC-21                                                                               |
| `test/rate-limit/rate-limit-logging.test.ts`                                                                                | AC-22, AC-24                                                                                 |
| `test/config/rate-limit-config.test.ts`                                                                                     | Parser and validator unit and property tests                                                             |
| `test/rate-limit/evaluate-limits.test.ts`, `rate-limit-store.test.ts`, `rate-limit-response.test.ts`, `limit-names.test.ts` | Unit tests of the pure pieces (tie-breaks, clamping, skew)                                   |
| `test/logging/http-logger.test.ts`                                                                                          | `requestLogLevel` unit test                                                                  |

Splitting the AC tests across files keeps each one under the 250-line limit.

## 3. Types

Conventions, from CLAUDE.md and the TS advanced-types guidance:

- Everything is `readonly`, and config objects are deeply readonly.
- Variants are discriminated unions with a `kind` or `event` tag.
- Brands give domain identifiers nominal types, so an `OrgId` can't be passed where a `ClientKey` is expected.
- Brand constructors exist **only** in the config parser, which is the one proven boundary where `as` is allowed.
- Lookups use `ReadonlyMap`, not plain objects. That avoids catch-all record types, and it means `/api/constructor/hello` can't match an inherited `Object.prototype` property: it gets a 403.

### 3.1 Brands and config (`src/shared/brand.ts`, `src/config/rate-limit-config.ts`)

```ts
// src/shared/brand.ts
declare const brandTag: unique symbol;

/** Nominal wrapper: `Brand<string, "OrgId">` is a string that only the config parser can create. */
export type Brand<T, Name extends string> = T & { readonly [brandTag]: Name };
```

```ts
// src/config/rate-limit-config.ts
import type { Brand } from "../shared/brand.js";
import type { LimitName } from "../rate-limit/limit-names.js";

export type ClientKey = Brand<string, "ClientKey">;
export type OrgId = Brand<string, "OrgId">;
export type TierName = Brand<string, "TierName">;
export type PositiveInt = Brand<number, "PositiveInt">;

/** One max per limit name. A mapped type, so adding a LimitName forces every tier to define it. */
export type TierLimits = { readonly [Name in LimitName]: PositiveInt };

export interface TierPolicy {
  readonly name: TierName;
  readonly limits: TierLimits;
}

/** A client with its tier already resolved, so nothing downstream does a lookup that might miss. */
export interface ClientRecord {
  readonly key: ClientKey;
  readonly org: OrgId;
  readonly tier: TierPolicy;
}

/** Validated, joined config. Produced only by parseRateLimitConfig. */
export interface RateLimitConfig {
  readonly windowSeconds: PositiveInt;
  readonly tiers: ReadonlyMap<TierName, TierPolicy>;
  readonly clients: ReadonlyMap<ClientKey, ClientRecord>;
}

/** The JSON file's shape, used by test fixtures. The parser accepts `unknown`, never this. */
export interface RateLimitConfigFile {
  readonly windowSeconds: number;
  readonly tiers: { readonly [tier: string]: { readonly [Name in LimitName]: number } };
  readonly clients: { readonly [key: string]: { readonly org: string; readonly tier: string } };
}

export function parseRateLimitConfig(input: unknown): RateLimitConfig;
```

**Parser algorithm.** Each step throws `Error` with the spec's message format, `<path> must be <expectation>, got <describeValue(value)>`.

1. `requireObject(input, "config")`.
2. `windowSeconds`: `requirePositiveInt`.
3. `tiers`: `requireObject`; zero own keys → `tiers must define at least one tier, got {}`. For each `[name, raw]` of `Object.entries`: `requireObject(raw, "tiers.<name>")`, then `requirePositiveInt` for each of `LIMIT_NAMES` (`tiers.<name>.<limit>`). Build `Map<TierName, TierPolicy>`.
4. `clients`: `requireObject`. For each entry: `requireNonEmptyString(org)`. `tier` must be a key of the tier map, otherwise `clients.<k>.tier must be one of "standard", "premium", got "gold"` (names quoted, in file order). Build `Map<ClientKey, ClientRecord>` with the `TierPolicy` object itself, not its name.
5. Return a frozen `RateLimitConfig`.

`describeValue(value: unknown): string` returns `"undefined"` for `undefined`, and `JSON.stringify(value)` otherwise. It covers every example in the spec: `null`, `0`, `{}`, `-5`, `""`, `"gold"`, `1.5`.

The validators are typed as assertion and narrowing functions, so the parser contains no `as` except where it applies a brand:

```ts
export function requireObject(
  value: unknown,
  path: string,
): asserts value is Readonly<Record<string, unknown>>;
export function requirePositiveInt(value: unknown, path: string): PositiveInt; // Number.isInteger(v) && v > 0
export function requireNonEmptyString(value: unknown, path: string): string;
```

### 3.2 Limit names and classification (`src/rate-limit/limit-names.ts`)

```ts
export const LIMIT_NAMES = ["all", "write"] as const;
export type LimitName = (typeof LIMIT_NAMES)[number]; // "all" | "write"

const WRITE_METHODS = ["POST", "PUT", "PATCH", "DELETE"] as const;
export type WriteMethod = (typeof WRITE_METHODS)[number];

export type RequestClass = "read" | "write";

/** Which limits a request class counts against, as a type: writes count toward both (spec decision 5). */
export type LimitsFor<Class extends RequestClass> = Class extends "write"
  ? readonly ["all", "write"]
  : readonly ["all"];

const LIMITS_BY_CLASS: { readonly [Class in RequestClass]: LimitsFor<Class> } = {
  read: ["all"],
  write: ["all", "write"],
};

export function classifyMethod(method: string): RequestClass; // WRITE_METHODS.some((m) => m === method)
export function limitsFor(requestClass: RequestClass): readonly [LimitName, ...LimitName[]];
```

`limitsFor` returns a non-empty tuple, so later code never handles "no limits apply".

### 3.3 Store (`src/rate-limit/rate-limit-store.ts`)

```ts
/** Counter key per org and limit. Counters are per org, not per client key (spec decision: shared budget). */
export type CounterKey = `org:${OrgId}:${LimitName}`;
export function counterKey(org: OrgId, limit: LimitName): CounterKey;

export interface WindowCount {
  /** Requests counted in the window, including this one (increment-then-check). */
  readonly count: number;
  /** Epoch ms at which the window this request was counted in ends. */
  readonly resetAt: number;
}

/**
 * Owned store boundary. Async so a Redis implementation (INCR + PEXPIRE, or a Lua script)
 * can replace the in-memory one without changing callers. The key is a plain string because
 * the store knows nothing about orgs.
 */
export interface RateLimitStore {
  increment(key: string, windowMs: number, now: number): Promise<WindowCount>;
}

export class MemoryFixedWindowStore implements RateLimitStore {
  readonly #windows = new Map<string, { windowStart: number; count: number }>();
  increment(key: string, windowMs: number, now: number): Promise<WindowCount>;
}
```

**Algorithm.** It is synchronous inside an `async` method, with no `await` between the read and the write, so each call is atomic on Node's single thread:

```
alignedStart = floor(now / windowMs) * windowMs
entry = windows.get(key)
if entry is undefined or alignedStart > entry.windowStart:   // first use, or a later window
    windows.set(key, { windowStart: alignedStart, count: 1 })
    return { count: 1, resetAt: alignedStart + windowMs }
entry.count += 1                                              // same window, or the clock moved back:
return { count: entry.count, resetAt: entry.windowStart + windowMs }   // the window never moves backwards
```

- Memory is bounded by the counter keys (orgs × 2), so there's no eviction. The README explains why.
- The mutable `entry` object is private state, and only `WindowCount` (readonly) leaves the class.

### 3.4 Evaluation (`src/rate-limit/evaluate-limits.ts`)

```ts
export interface LimitUsage {
  readonly name: LimitName;
  readonly max: PositiveInt;
  readonly count: number;
  readonly resetAt: number;
}

type NonEmpty<T> = readonly [T, ...T[]];

/** Discriminated on `kind`, so the middleware's switch is exhaustive. */
export type LimitOutcome =
  | {
      readonly kind: "allowed";
      readonly usages: NonEmpty<LimitUsage>;
      readonly binding: LimitUsage;
    }
  | {
      readonly kind: "rejected";
      readonly usages: NonEmpty<LimitUsage>;
      readonly exceeded: LimitUsage;
    }
  | { readonly kind: "unenforced"; readonly cause: unknown };

export interface EvaluateLimitsInput {
  readonly client: ClientRecord;
  readonly requestClass: RequestClass;
  readonly store: RateLimitStore;
  readonly windowMs: number;
  readonly now: number;
}

export function evaluateLimits(input: EvaluateLimitsInput): Promise<LimitOutcome>;
export function pickBindingLimit(usages: NonEmpty<LimitUsage>): LimitUsage;
export function pickExceededLimit(usages: NonEmpty<LimitUsage>): LimitUsage | undefined;
```

`evaluateLimits`:

1. Map `limitsFor(requestClass)` to `store.increment(counterKey(org, name), windowMs, now)` and await them with `Promise.all`. Every applicable counter is incremented, even when another one is already exceeded (spec decision 7: rejected requests consume quota).
2. If any increment rejects, return `{ kind: "unenforced", cause }`. That's fail open (decision 11). This `try/catch` turns an error into an outcome; it isn't there just to call `next(err)`, so CLAUDE.md's Express 5 rule doesn't apply.
3. Build the `LimitUsage`s in `LIMIT_NAMES` order.
4. If `pickExceededLimit` finds one, return `rejected`; otherwise return `allowed` with `pickBindingLimit`.

The tie-breaks are pure and unit-tested:

| Function            | Picks                                                                                | Ties                                                                                           |
| ------------------- | ------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------- |
| `pickExceededLimit` | Among usages with `count > max`, the one with the **latest** `resetAt` (decision 8). | The later name in `LIMIT_NAMES`, i.e. `write`, the more specific limit. AC-13 depends on this. |
| `pickBindingLimit`  | The lowest `max − count`.                                                            | The later name in `LIMIT_NAMES`.                                                               |

### 3.5 Response (`src/rate-limit/rate-limit-response.ts`)

```ts
/** Template literal type: the four IETF draft header names (draft-ietf-httpapi-ratelimit-headers). */
type RateLimitField = "Limit" | "Remaining" | "Reset" | "Policy";
export type RateLimitHeaderName = `RateLimit-${RateLimitField}`;
export type RateLimitHeaders = { readonly [Header in RateLimitHeaderName]: string };

export interface TooManyRequestsBody {
  readonly error: "Too Many Requests";
  readonly message: string;
  readonly limit: {
    readonly name: LimitName;
    readonly max: number;
    readonly windowSeconds: number;
  };
  readonly tier: string;
  readonly retryAfterSeconds: number;
}

export interface RateLimitResponseInput {
  readonly usages: NonEmpty<LimitUsage>;
  readonly reported: LimitUsage; // binding when allowed, exceeded when rejected
  readonly windowSeconds: number;
  readonly now: number;
}

/** Seconds until resetAt, rounded up and at least 1 (decision 13). */
export function secondsUntil(resetAt: number, now: number): number;
export function buildRateLimitHeaders(input: RateLimitResponseInput): RateLimitHeaders;
export function buildTooManyRequestsBody(
  input: RateLimitResponseInput & { readonly client: ClientRecord },
): TooManyRequestsBody;
```

| Header                                          | Value                                                                        |
| ----------------------------------------------- | ---------------------------------------------------------------------------- |
| `RateLimit-Limit`                               | `reported.max`                                                               |
| `RateLimit-Remaining`                           | `max(0, reported.max − reported.count)`                                      |
| `RateLimit-Reset`                               | `secondsUntil(reported.resetAt, now)`                                        |
| `RateLimit-Policy`                              | `usages.map(u => `${u.max};w=${windowSeconds};name="${u.name}"`).join(", ")` |
| `Retry-After` (429 only, set by the middleware) | equal to `RateLimit-Reset`                                                   |

The 429 message is `` `${name} limit of ${max} requests per ${windowSeconds}s exceeded for org ${org}` ``.

### 3.6 Client resolution (`src/clients/*`)

```ts
// client-directory.ts
export interface ClientDirectory {
  find(key: string): Promise<ClientRecord | undefined>;
}

export class InMemoryClientDirectory implements ClientDirectory {
  constructor(clients: ReadonlyMap<ClientKey, ClientRecord>);
  find(key: string): Promise<ClientRecord | undefined>; // Map lookup, so inherited names miss
}
```

`find` takes a plain `string` because the key comes straight from the URL. A `ReadonlyMap<ClientKey, …>` can't be indexed by a plain string, so the class keeps a `ReadonlyMap<string, ClientRecord>` view internally. `Map<ClientKey, V>` is assignable to it.

```ts
// resolve-client.ts
export interface ClientKeyParams {
  readonly clientKey: string;
}

/** Typed res.locals for every handler mounted after the resolver. */
export interface ClientLocals {
  client?: ClientRecord;
}

export interface ResolveClientOptions {
  readonly directory: ClientDirectory;
}

export function resolveClient(
  options: ResolveClientOptions,
): RequestHandler<ClientKeyParams, unknown, unknown, ParsedQs, ClientLocals>;

/** Throws when the resolver didn't run, so a wiring bug becomes a 500 and not a silent pass-through. */
export function getResolvedClient(res: Response<unknown, ClientLocals>): ClientRecord;
```

`res.locals` is typed through Express's `LocalsObj` generic, not a global `Express.Locals` augmentation. With augmentation, `res.locals` is `Record<string, any> & Locals` and `client` collapses to `any`. With the generic, `client` keeps its real type, with no guard or cast.

> **Check during implementation:** `app.use("/api/:clientKey", resolveClient(...), rateLimit(...), apiRouter)` should infer `LocalsObj = ClientLocals`. If Express's overloads reject it, give `rateLimit` the same generic signature. Don't fall back to `as`.

`getResolvedClient` throws `` `rate limiter requires resolveClient to run first; res.locals.client is ${describeValue(value)}` ``.

### 3.7 Logging (`src/logging/*`)

```ts
// create-logger.ts
export interface CreateLoggerOptions {
  readonly now: () => number;
  readonly destination?: DestinationStream; // default: pino.destination(1), stdout
}
export function createLogger(options: CreateLoggerOptions): Logger;
// pino({ formatters: { level: (label) => ({ level: label }) },
//        timestamp: () => `,"time":"${new Date(now()).toISOString()}"` }, destination)
```

```ts
// log-events.ts — one union, so each event's fields and level are checked at compile time.
export type LogEvent =
  | {
      readonly event: "rate_limit.rejected";
      readonly org: OrgId;
      readonly tier: TierName;
      readonly limit: LimitName;
      readonly max: number;
      readonly count: number;
      readonly retryAfterSeconds: number;
    }
  | { readonly event: "rate_limit.store_error"; readonly org: OrgId; readonly error: string }
  | { readonly event: "client.unknown_key"; readonly clientKey: string };

type EventName = LogEvent["event"];
const EVENT_LEVELS: { readonly [Name in EventName]: "warn" | "error" } = {
  "rate_limit.rejected": "warn",
  "rate_limit.store_error": "error",
  "client.unknown_key": "warn",
};

/** Writes an event line with msg = event name. `log` is req.log, so the line carries reqId. */
export function logEvent(log: Logger, entry: LogEvent): void; // log[EVENT_LEVELS[entry.event]](entry, entry.event)
```

```ts
// http-logger.ts
export function createHttpLogger(logger: Logger): HttpLogger;
// pinoHttp({ logger, quietReqLogger: true,
//            autoLogging: { ignore: (req) => req.url === "/health" },
//            customLogLevel: (_req, res, err) => requestLogLevel(res.statusCode, err) })
export function requestLogLevel(statusCode: number, err: unknown): "info" | "warn" | "error";
// err or 5xx → "error"; 4xx → "warn"; otherwise "info"
```

`store_error.error` is the message: `cause instanceof Error ? cause.message : describeValue(cause)`.

> **Check during implementation:** AC-23 expects `req.url` of `/api/globex/hello` in the `request completed` line. The Express router strips the mount path from `req.url`. Check what pino's request serializer writes. If it writes the stripped path, add `serializers: { req: … }` using `req.originalUrl`.

### 3.8 Middleware (`src/rate-limit/rate-limit-middleware.ts`)

```ts
export interface RateLimitOptions {
  readonly windowSeconds: PositiveInt;
  readonly store: RateLimitStore;
  readonly now: () => number;
}

export function rateLimit(
  options: RateLimitOptions,
): RequestHandler<ClientKeyParams, unknown, unknown, ParsedQs, ClientLocals>;
```

Body, about 25 lines:

```
client = getResolvedClient(res)
now = options.now()
outcome = await evaluateLimits({ client, requestClass: classifyMethod(req.method), store, windowMs, now })
switch (outcome.kind):
  "unenforced": logEvent(req.log, store_error); next(); return             // fail open, no headers
  "allowed":    res.set(buildRateLimitHeaders({ ..., reported: outcome.binding })); next(); return
  "rejected":   headers = buildRateLimitHeaders({ ..., reported: outcome.exceeded })
                res.set(headers).set("Retry-After", headers["RateLimit-Reset"])
                logEvent(req.log, rejected)
                res.status(429).json(buildTooManyRequestsBody(...)); return
```

The `switch` ends with a `never` check (`const unreachable: never = outcome`), so adding an outcome kind is a compile error.

### 3.9 App and server

```ts
// src/app.ts
export interface AppOptions {
  readonly config: unknown; // raw config in the file's shape; validated by parseRateLimitConfig
  readonly now?: () => number; // default Date.now
  readonly logger?: Logger; // default createLogger({ now })
  readonly store?: RateLimitStore; // default new MemoryFixedWindowStore()
}

export function createApp(options: AppOptions): Express;
```

`createApp` first runs `const config = parseRateLimitConfig(options.config)`, so an invalid config throws before any middleware exists (AC-25).

Mount order. The order is the behavior: `/health` must come before the resolver.

```ts
app.use(createHttpLogger(logger));
app.get("/health", ...);
app.use(express.json());
app.use(
  "/api/:clientKey",
  resolveClient({ directory: new InMemoryClientDirectory(config.clients) }),
  rateLimit({ windowSeconds: config.windowSeconds, store, now }),
  createApiRouter(),
);
```

`createApiRouter()` returns `Router({ mergeParams: true })` with these routes:

- `GET /hello` → `{ message: "Hello, <clientKey>!" }`
- `POST /items` → 201, echoing the body
- `PUT /items/:id` → 200, `{ id, ...body }`
- `DELETE /items/:id` → 204

`HEAD` reaches the `GET` handler, and `OPTIONS` gets Express's automatic reply. `PATCH` has no route and returns 404 _after_ the limiter, so it's still counted and gets headers (AC-6).

`src/server.ts`:

```ts
const configPath = process.env.RATE_LIMIT_CONFIG ?? "config/rate-limits.json";
const raw: unknown = JSON.parse(readFileSync(configPath, "utf8"));
createApp({ config: raw }).listen(port, ...);
```

`server.ts` contains no branching beyond `??`, and an invalid config throws from `createApp` and crashes the process before it listens.

## 4. Interactions

```mermaid
sequenceDiagram
  autonumber
  participant C as Client
  participant HL as httpLogger (pino-http)
  participant RC as resolveClient
  participant CD as ClientDirectory
  participant RL as rateLimit
  participant EV as evaluateLimits
  participant ST as RateLimitStore
  participant API as apiRouter

  C->>HL: POST /api/globex/items {"name":"x"}
  HL->>HL: assign reqId, req.log = child({ reqId })
  HL->>RC: next() (after express.json)
  RC->>CD: find("globex")
  alt unknown key
    CD-->>RC: undefined
    RC->>HL: req.log.warn(client.unknown_key)
    RC-->>C: 403 {"error":"Forbidden",...}
  else known key
    CD-->>RC: ClientRecord {org: globex, tier: standard}
    RC->>RL: res.locals.client = record; next()
    RL->>EV: evaluateLimits({ client, requestClass: "write", now })
    par for each applicable limit
      EV->>ST: increment("org:globex:all", 60000, now)
      EV->>ST: increment("org:globex:write", 60000, now)
    end
    alt store rejects
      ST-->>EV: Error("store unavailable")
      EV-->>RL: { kind: "unenforced" }
      RL->>HL: req.log.error(rate_limit.store_error)
      RL->>API: next(), no RateLimit headers (fail open)
      API-->>C: 201
    else count over max for some limit
      ST-->>EV: { count: 21, resetAt }
      EV-->>RL: { kind: "rejected", exceeded: write }
      RL->>HL: req.log.warn(rate_limit.rejected)
      RL-->>C: 429 + Retry-After + RateLimit-* + body
    else within every limit
      ST-->>EV: { count, resetAt } per limit
      EV-->>RL: { kind: "allowed", binding }
      RL->>API: set RateLimit-*; next()
      API-->>C: 201 {"name":"x"}
    end
  end
  HL->>HL: on finish: "request completed" (info, or warn for 4xx, error for 5xx)
```

`GET /health` is handled before `resolveClient`, and its finish isn't logged. `GET /api/` matches neither mount, so Express's final handler returns a 404 that does get logged.

## 5. Test support

```ts
// test/fakes/fake-clock.ts
export class FakeClock {
  constructor(iso: string);
  readonly now: () => number; // an arrow property, so `clock.now` can be passed directly
  set(iso: string): void;
  advance(ms: number): void;
}

// test/fakes/log-capture.ts — a pino DestinationStream that keeps parsed lines.
export class LogCapture implements DestinationStream {
  readonly lines: unknown[];
  write(line: string): void; // this.lines.push(JSON.parse(line) as unknown)
  withEvent(event: string): unknown[];
}

// test/fakes/failing-store.ts
export class FailingStore implements RateLimitStore {
  increment(): Promise<WindowCount>; // Promise.reject(new Error("store unavailable"))
}

// test/support/test-app.ts
export interface TestApp {
  readonly app: Express;
  readonly clock: FakeClock;
  readonly logs: LogCapture;
}
export function buildTestApp(options?: {
  readonly config?: RateLimitConfigFile;
  readonly store?: RateLimitStore;
}): TestApp;
// The clock starts at 2026-01-01T00:00:00Z (Background). Config defaults to TEST_CONFIG_FILE and is passed
// raw, in the file's shape, to createApp, which validates it, so every test exercises the real parser.
// Never pass an already-parsed RateLimitConfig: createApp rejects it (`tiers must be an object, got a Map`).

export function sendRequests(
  app: Express,
  count: number,
  send: (agent: TestAgent) => Test,
): Promise<Response[]>;
// Runs `count` requests one after another. AC-20 uses Promise.all directly for parallel requests.
```

Tests assert log lines with `expect(logs.lines).toContainEqual(expect.objectContaining({...}))`. That's the spec's "a log line includes".

Setup steps such as "org globex has made N requests" go through HTTP with `sendRequests`, never by seeding the store, because the spec allows only observable behavior. Premium's 500 requests take well under a second with supertest.

## 6. Acceptance criteria → components

| AC    | Main components                                                                   | Test file                               |
| ----- | --------------------------------------------------------------------------------- | --------------------------------------- |
| 1     | app mount order                                                                   | `app.test.ts`                           |
| 2     | `resolveClient`, `InMemoryClientDirectory`, `logEvent`                            | `clients/resolve-client.test.ts`        |
| 3     | app mount path                                                                    | `app.test.ts`                           |
| 4–6   | `classifyMethod`, `evaluateLimits`, `pickBindingLimit`, `buildRateLimitHeaders`   | `rate-limit/rate-limit-headers.test.ts` |
| 7–14  | `evaluateLimits`, `pickExceededLimit`, `buildTooManyRequestsBody`, parser (AC-14) | `rate-limit/tier-limits.test.ts`        |
| 15–16 | `counterKey` (per org)                                                            | `rate-limit/tier-limits.test.ts`        |
| 17–19 | `MemoryFixedWindowStore` alignment, `secondsUntil`                                | `rate-limit/window-timing.test.ts`      |
| 20    | store atomicity                                                                   | `rate-limit/window-timing.test.ts`      |
| 21    | store's "never move backwards" rule                                               | `rate-limit/window-timing.test.ts`      |
| 22    | `logEvent`, `createHttpLogger` (`reqId`)                                          | `rate-limit/rate-limit-logging.test.ts` |
| 23    | `createHttpLogger`, `requestLogLevel`                                             | `app.test.ts`                           |
| 24    | `evaluateLimits` `unenforced` path, `FailingStore`                                | `rate-limit/rate-limit-logging.test.ts` |
| 25    | `createApp` → `parseRateLimitConfig`, validators                                                | `app.test.ts`                           |

Unit tests that go beyond the ACs (CLAUDE.md requires a test for every new function):

- `InMemoryClientDirectory.find("constructor")` returns `undefined`.
- `getResolvedClient` throws when there's no client.
- `pickBindingLimit` and `pickExceededLimit` tie-breaks.
- `secondsUntil` clamps to 1.
- The store's backwards-clock branch.
- `requestLogLevel` for 200, 404 and 500.
- `describeValue(undefined)`.

## 7. Build order (TDD)

Each step is red → green → `npm run check`.

1. `brand.ts`, the config validators and `parseRateLimitConfig`, plus `config/rate-limits.json`; then `createApp` validating its config (AC-25).
2. `limit-names.ts`, then `MemoryFixedWindowStore` (unit tests for alignment and skew).
3. `evaluate-limits.ts` and `rate-limit-response.ts` (unit tests for the tie-breaks and headers).
4. `create-logger.ts`, `log-events.ts`, `http-logger.ts`, and the test fakes and support.
5. `client-directory.ts` and `resolve-client.ts`.
6. `rate-limit-middleware.ts`, `api-router.ts` and the new `createApp`. Then the AC suites in spec order, starting with AC-1 to AC-6.
7. `server.ts`, then the README.

## 8. Known risks to check early

| Risk                                                                  | Check               | Fallback                                                                          |
| --------------------------------------------------------------------- | ------------------- | --------------------------------------------------------------------------------- |
| Express's `app.use` overloads don't infer `ClientLocals`              | Typecheck at step 6 | Explicit generic arguments on `app.use`, never `as`                               |
| pino-http logs the router-stripped `req.url`                          | AC-23               | A custom `req` serializer using `originalUrl`                                     |
| `pino.destination(1)` is async by default and may lose lines on crash | Not tested          | Fine for a PoC; the README mentions it                                            |
| 500 sequential supertest requests per premium scenario slow the suite | `npm test` time     | Keep them sequential; if it's slow, reduce premium cases to the outline rows only |
