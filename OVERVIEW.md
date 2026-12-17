# Rate limiter challenge: overview

An Express 5 + TypeScript API that stops one tenant from starving the others. Each client gets a per-minute budget set by its tier. Writes are capped harder than reads. A limited client gets a `429` that says which limit it hit and when to retry. Limits live in a JSON file, not in code.

- Repository: <https://github.com/jcteague/rate-limiter-challenge>
- Full contract: [`specs/001-tenant-rate-limiting.md`](specs/001-tenant-rate-limiting.md)
- Implementation design: [`specs/001-tenant-rate-limiting.design.md`](specs/001-tenant-rate-limiting.design.md)
- API, configuration, decisions and known failure modes: [`README.md`](README.md)

## Get it from GitHub

Needs Node 22 or later and npm.

```bash
git clone https://github.com/jcteague/rate-limiter-challenge.git
cd rate-limiter-challenge
npm install
```

Run the server:

```bash
npm run dev                     # http://localhost:3000, reloads on change
# or
npm run build && npm start      # compiled, from dist/
```

If something else already listens on port 3000, pick another port with `PORT=3100 npm run dev`, then pass `--url http://localhost:3100` to the demo below.

Send a burst of requests while the server runs, and watch the limiter work:

```bash
npm run demo:rate-limit -- --method POST --count 25    # globex's write limit is 20
npm run demo:rate-limit -- --method GET --count 101    # globex's overall limit is 100
```

Run the quality gate: formatting, type checking, linting, duplication, tests with coverage, and complexity (CRAP) scores:

```bash
npm run check
```

## Proof of concept

The three parts the challenge asks for: the configuration schema, the middleware, and an integration example with sample routes. The code below is copied verbatim from the repository.

### Configuration schema

`config/rate-limits.json` is read once at startup (override the path with `RATE_LIMIT_CONFIG`). Changing it needs a restart.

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

| Field           | Rule                                                                                                     |
| --------------- | -------------------------------------------------------------------------------------------------------- |
| `windowSeconds` | Positive integer. The length of every window.                                                            |
| `tiers`         | Any key is a tier name. Each tier sets two positive-integer limits per window.                           |
| `tiers.*.all`   | Counts every request.                                                                                    |
| `tiers.*.write` | Counts only `POST`, `PUT`, `PATCH` and `DELETE`. A write counts toward both `all` and `write`.           |
| `clients`       | Each key is a client key, the path segment in `/api/<clientKey>/...`. Its `tier` must name a tier above. |

`createApp` validates the file before any route exists. An invalid file stops the server with exit code 1 and a message naming the field, the bad value and what was expected:

```text
Error: clients.acme.tier must be one of "standard", "premium", got "gold"
```

### Integration example: wiring the middleware

`createApp()` mounts the chain. `/health` sits before the resolver, so it's never limited. The limiter sits after the resolver, so it always has a client.

```ts
// src/app.ts
import express, { type Express } from "express";
import type { Logger } from "pino";
import { createApiRouter } from "./api/api-router.js";
import { InMemoryClientDirectory } from "./clients/client-directory.js";
import { resolveClient } from "./clients/resolve-client.js";
import { parseRateLimitConfig } from "./config/rate-limit-config.js";
import { createLogger } from "./logging/create-logger.js";
import { createHttpLogger } from "./logging/http-logger.js";
import { rateLimit } from "./rate-limit/rate-limit-middleware.js";
import { MemoryFixedWindowStore, type RateLimitStore } from "./rate-limit/rate-limit-store.js";

export interface AppOptions {
  /** The raw config, in config/rate-limits.json's shape. createApp validates it. */
  readonly config: unknown;
  /** The clock for rate-limit windows and log times. Defaults to Date.now. */
  readonly now?: () => number;
  /** Defaults to createLogger({ now }), writing JSON lines to stdout. */
  readonly logger?: Logger;
  /** Defaults to a new MemoryFixedWindowStore. */
  readonly store?: RateLimitStore;
}

/**
 * Builds the Express app. Validates the config first, so an invalid config throws here, before any
 * route exists, and server.ts exits with that message (spec 001, AC-25 and decision 18).
 *
 * The mount order is the behavior (spec 001, "Behavior"): /health sits before the resolver so it is
 * never limited, and the limiter sits after the resolver so it always has a client.
 *
 * @example
 * createApp({ config: JSON.parse(readFileSync("config/rate-limits.json", "utf8")) }).listen(3000);
 */
export function createApp(options: AppOptions): Express {
  const config = parseRateLimitConfig(options.config);
  const { now = Date.now, store = new MemoryFixedWindowStore() } = options;
  const logger = options.logger ?? createLogger({ now });
  const app = express();

  app.use(createHttpLogger(logger));
  app.get("/health", (_req, res) => {
    res.json({ status: "ok" });
  });
  app.use(express.json());
  app.use(
    "/api/:clientKey",
    resolveClient({ directory: new InMemoryClientDirectory(config.clients) }),
    rateLimit({ windowSeconds: config.windowSeconds, store, now }),
    createApiRouter(),
  );

  return app;
}
```

### The middleware

`rateLimit` counts each request against its client's tier limits, then either lets it through with `RateLimit-*` headers or answers 429. If the store fails, it logs the error and lets the request through with no headers (fail open).

```ts
// src/rate-limit/rate-limit-middleware.ts
import { inspect } from "node:util";
import type { RequestHandler, Response } from "express";
import type { Logger } from "pino";
import type { ParsedQs } from "qs";
import {
  getResolvedClient,
  type ClientKeyParams,
  type ClientLocals,
} from "../clients/resolve-client.js";
import type { PositiveInt } from "../config/config-validators.js";
import type { ClientRecord } from "../config/rate-limit-config.js";
import { logEvent } from "../logging/log-events.js";
import { evaluateLimits, type LimitOutcome } from "./evaluate-limits.js";
import { classifyMethod } from "./limit-names.js";
import { buildRateLimitHeaders, buildTooManyRequestsBody } from "./rate-limit-response.js";
import type { RateLimitStore } from "./rate-limit-store.js";

export interface RateLimitOptions {
  readonly windowSeconds: PositiveInt;
  readonly store: RateLimitStore;
  readonly now: () => number;
}

type RejectedOutcome = Extract<LimitOutcome, { readonly kind: "rejected" }>;

/** What one request's response needs, so the 429 path takes one argument instead of five. */
interface Rejection {
  readonly res: Response<unknown, ClientLocals>;
  readonly log: Logger;
  readonly client: ClientRecord;
  readonly outcome: RejectedOutcome;
  readonly windowSeconds: number;
  readonly now: number;
}

/**
 * Middleware that counts each request against its client's tier limits, then lets it through with
 * IETF draft RateLimit headers or answers 429 (spec 001, "Behavior", step 4). Mount it after
 * resolveClient: without a resolved client it throws, so a wiring bug is a 500, not a free pass.
 *
 * @example
 * app.use("/api/:clientKey", resolveClient({ directory }), rateLimit({ windowSeconds, store, now }), router);
 */
export function rateLimit(
  options: RateLimitOptions,
): RequestHandler<ClientKeyParams, unknown, unknown, ParsedQs, ClientLocals> {
  const { windowSeconds, store, now } = options;
  const windowMs = windowSeconds * 1000;
  return async (req, res, next) => {
    const client = getResolvedClient(res);
    const at = now();
    const requestClass = classifyMethod(req.method);
    const outcome = await evaluateLimits({ client, requestClass, store, windowMs, now: at });
    if (outcome.kind === "unenforced") {
      // Fail open with no headers, so their absence tells the client nothing was enforced
      // (spec 001, decisions 11 and 15).
      const error = describeStoreError(outcome.cause);
      logEvent(req.log, { event: "rate_limit.store_error", clientKey: client.key, error });
      next();
      return;
    }
    if (outcome.kind === "rejected") {
      reject({ res, log: req.log, client, outcome, windowSeconds, now: at });
      return;
    }
    // Narrowed to "allowed": a new outcome kind fails to compile here, with no unreachable branch.
    const { usages, binding } = outcome;
    res.set(buildRateLimitHeaders({ usages, reported: binding, windowSeconds, now: at }));
    next();
  };
}

/** Answers 429 for the exceeded limit that resets last, and logs the rejection. */
function reject(rejection: Rejection): void {
  const { res, log, client, outcome, windowSeconds, now } = rejection;
  const { usages, exceeded } = outcome;
  const responseInput = { usages, reported: exceeded, windowSeconds, now };
  const headers = buildRateLimitHeaders(responseInput);
  const body = buildTooManyRequestsBody({ ...responseInput, client });
  logEvent(log, {
    event: "rate_limit.rejected",
    clientKey: client.key,
    tier: client.tier.name,
    limit: exceeded.name,
    max: exceeded.max,
    count: exceeded.count,
    retryAfterSeconds: body.retryAfterSeconds,
  });
  // Retry-After (RFC 6585, RFC 9110 §10.2.3) equals RateLimit-Reset.
  res.set(headers).set("Retry-After", headers["RateLimit-Reset"]).status(429).json(body);
}

/**
 * The store_error line's text. A store may reject with anything, so a non-Error goes through
 * util.inspect: JSON.stringify throws on a BigInt or a cycle. Describing can still throw (a custom
 * inspect method, a message getter), so a fixed text stands in rather than turn fail open into a
 * 500 (code review of spec 001, step 6).
 */
function describeStoreError(cause: unknown): string {
  try {
    return cause instanceof Error ? cause.message : inspect(cause);
  } catch {
    return "unprintable store error";
  }
}
```

The counting itself is in `src/rate-limit/evaluate-limits.ts` and `src/rate-limit/rate-limit-store.ts`, and the headers and 429 body in `src/rate-limit/rate-limit-response.ts`.

### Sample routes

| Method | Path                        | Success | Other statuses |
| ------ | --------------------------- | ------- | -------------- |
| GET    | `/health`                   | 200     | none           |
| GET    | `/api/:clientKey/hello`     | 200     | 403, 429       |
| POST   | `/api/:clientKey/items`     | 201     | 403, 429       |
| PUT    | `/api/:clientKey/items/:id` | 200     | 403, 429       |
| DELETE | `/api/:clientKey/items/:id` | 204     | 403, 429       |

```ts
// src/api/api-router.ts
import { Router } from "express";
import type { ClientKeyParams } from "../clients/resolve-client.js";

interface ItemParams extends ClientKeyParams {
  readonly id: string;
}

/**
 * The API's stub routes, mounted under /api/:clientKey behind the resolver and the limiter. They
 * persist nothing: they exist so the limiter has reads and writes to work on (spec 001, "HTTP").
 * PATCH has no route, so it gets a 404, but only after the limiter has counted it as a write (AC-6).
 *
 * @example
 * app.use("/api/:clientKey", resolveClient(...), rateLimit(...), createApiRouter());
 */
export function createApiRouter(): Router {
  // mergeParams, so the handlers see the :clientKey of the path the router is mounted on.
  const router = Router({ mergeParams: true });

  router.get<"/hello", ClientKeyParams>("/hello", (req, res) => {
    res.json({ message: `Hello, ${req.params.clientKey}!` });
  });
  router.post("/items", (req, res) => {
    res.status(201).json(req.body);
  });
  router.put<"/items/:id", ItemParams>("/items/:id", (req, res) => {
    // Object.assign is { id, ...body } for a body TypeScript only knows as unknown.
    res.json(Object.assign({ id: req.params.id }, req.body));
  });
  router.delete("/items/:id", (_req, res) => {
    res.status(204).end();
  });

  return router;
}
```

Try them against a running server:

```bash
curl -i localhost:3000/health                      # 200, never limited
curl -i localhost:3000/api/globex/hello            # 200 with RateLimit-* headers
curl -i -X POST localhost:3000/api/globex/items \
  -H 'Content-Type: application/json' -d '{"name":"x"}'   # 201, counts as a write
curl -i localhost:3000/api/nope/hello              # 403, unknown client key
```

A rejected request gets 429, a `Retry-After` header, and a body naming the limit it hit:

```json
{
  "error": "Too Many Requests",
  "message": "write limit of 20 requests per 60s exceeded for client globex",
  "limit": { "name": "write", "max": 20, "windowSeconds": 60 },
  "tier": "standard",
  "retryAfterSeconds": 42
}
```

## Code structure

```text
config/rate-limits.json     tiers, their limits, and which client is in which tier
src/                        the application
scripts/                    quality-gate tooling and the demo script
test/                       Vitest tests, mirroring src/ and scripts/
specs/                      the feature spec and its implementation design
docs/                       the log of how the project was built with agents
```

### Request flow

```text
request
  → request logger (pino-http)      assigns reqId; logs "request completed" when done
  → GET /health                     answered here, so it's never limited
  → express.json()                  a malformed body gets 400 before anything is counted
  → resolveClient                   /api/:clientKey → client record, or 403
  → rateLimit                       count, then allow with headers or answer 429
  → API router                      hello and item stubs
```

### `src/`

Code is grouped by feature, one responsibility per module.

| Module                                | Job                                                                     |
| ------------------------------------- | ----------------------------------------------------------------------- |
| `app.ts`                              | `createApp()`: validates the config and mounts the chain above          |
| `server.ts`                           | Reads env and the config file, then listens. The only place with I/O.   |
| `config/`                             | Parses and validates the config file into typed, branded values         |
| `clients/`                            | `ClientDirectory` (key lookup) and the `resolveClient` middleware       |
| `rate-limit/limit-names.ts`           | Read/write classification, and which limits apply                       |
| `rate-limit/rate-limit-store.ts`      | The `RateLimitStore` interface and the in-memory fixed-window store     |
| `rate-limit/evaluate-limits.ts`       | Increments every applicable counter, then decides allowed or rejected   |
| `rate-limit/rate-limit-response.ts`   | Header values and the 429 body                                          |
| `rate-limit/rate-limit-middleware.ts` | `rateLimit`: connects the pieces above to Express and logging           |
| `logging/`                            | The pino logger, the request logger and typed event lines               |
| `api/api-router.ts`                   | Stub routes that give the limiter reads and writes to work on           |
| `shared/brand.ts`                     | Branded types, so a client key can't be passed where a tier is expected |

The middleware depends only on the `RateLimitStore` interface. A Redis store would be a new class, with no changes to the middleware.

### `scripts/`

| Path                        | Job                                                                                        |
| --------------------------- | ------------------------------------------------------------------------------------------ |
| `rate-limit-demo.ts`        | Entry point for `npm run demo:rate-limit`                                                  |
| `rate-limit-demo/`          | Parses the demo's flags, sends the burst (one by one or all at once) and prints the report |
| `check-changed-coverage.ts` | `npm run check:coverage`: requires 95% coverage of the lines and branches a change touches |
| `changed-coverage/`         | Reads the git diff and the lcov report and summarizes them for the script above            |

### `test/`

- Every module has a test file at the matching path.
- Each acceptance criterion in the spec has one integration test named `AC-n: <title>`.
- Tests go through `createApp()` with injected fakes (`test/fakes/`): `FakeClock`, `LogCapture`, `FailingStore` and so on. No test sleeps, mocks modules or calls the network.
- Property-based tests use fast-check.
- 182 tests. The quality gate fails below 95% coverage; the suite measures 100% of lines, branches, functions and statements.

## Demo runs

These are three runs of the demo script against the dev server, with the default config. The client is `globex`, a standard-tier client: 100 requests a minute overall, 20 of them writes.

The 101-GET run had a window to itself. The 25-POST run and the 75-GET run came next and shared a window. Writes also count toward the overall limit, so those 25 POSTs used 25 of the 100. That is why the 75 GETs start at 74 remaining and end at exactly 0.

### 101 GETs: the overall limit stops the 101st

The first 100 requests get 200. Request 101 gets 429 with `Retry-After`.

```text
> rate-limiter-challenge@1.0.0 demo:rate-limit
> tsx scripts/rate-limit-demo.ts --method GET --count 101

Sending 101 sequential GET requests as "globex" to http://localhost:3000

#1  200  limit=100 remaining=99 reset=51s
#2  200  limit=100 remaining=98 reset=51s
#3  200  limit=100 remaining=97 reset=51s
#4  200  limit=100 remaining=96 reset=51s
#5  200  limit=100 remaining=95 reset=51s
#6  200  limit=100 remaining=94 reset=51s
#7  200  limit=100 remaining=93 reset=51s
#8  200  limit=100 remaining=92 reset=51s
#9  200  limit=100 remaining=91 reset=51s
#10  200  limit=100 remaining=90 reset=51s
#11  200  limit=100 remaining=89 reset=51s
#12  200  limit=100 remaining=88 reset=51s
#13  200  limit=100 remaining=87 reset=51s
#14  200  limit=100 remaining=86 reset=51s
#15  200  limit=100 remaining=85 reset=51s
#16  200  limit=100 remaining=84 reset=51s
#17  200  limit=100 remaining=83 reset=51s
#18  200  limit=100 remaining=82 reset=51s
#19  200  limit=100 remaining=81 reset=51s
#20  200  limit=100 remaining=80 reset=51s
#21  200  limit=100 remaining=79 reset=51s
#22  200  limit=100 remaining=78 reset=51s
#23  200  limit=100 remaining=77 reset=51s
#24  200  limit=100 remaining=76 reset=51s
#25  200  limit=100 remaining=75 reset=51s
#26  200  limit=100 remaining=74 reset=51s
#27  200  limit=100 remaining=73 reset=51s
#28  200  limit=100 remaining=72 reset=51s
#29  200  limit=100 remaining=71 reset=51s
#30  200  limit=100 remaining=70 reset=51s
#31  200  limit=100 remaining=69 reset=51s
#32  200  limit=100 remaining=68 reset=51s
#33  200  limit=100 remaining=67 reset=51s
#34  200  limit=100 remaining=66 reset=51s
#35  200  limit=100 remaining=65 reset=51s
#36  200  limit=100 remaining=64 reset=51s
#37  200  limit=100 remaining=63 reset=51s
#38  200  limit=100 remaining=62 reset=51s
#39  200  limit=100 remaining=61 reset=51s
#40  200  limit=100 remaining=60 reset=51s
#41  200  limit=100 remaining=59 reset=51s
#42  200  limit=100 remaining=58 reset=51s
#43  200  limit=100 remaining=57 reset=51s
#44  200  limit=100 remaining=56 reset=51s
#45  200  limit=100 remaining=55 reset=51s
#46  200  limit=100 remaining=54 reset=51s
#47  200  limit=100 remaining=53 reset=51s
#48  200  limit=100 remaining=52 reset=51s
#49  200  limit=100 remaining=51 reset=51s
#50  200  limit=100 remaining=50 reset=51s
#51  200  limit=100 remaining=49 reset=51s
#52  200  limit=100 remaining=48 reset=51s
#53  200  limit=100 remaining=47 reset=51s
#54  200  limit=100 remaining=46 reset=51s
#55  200  limit=100 remaining=45 reset=51s
#56  200  limit=100 remaining=44 reset=51s
#57  200  limit=100 remaining=43 reset=51s
#58  200  limit=100 remaining=42 reset=51s
#59  200  limit=100 remaining=41 reset=51s
#60  200  limit=100 remaining=40 reset=51s
#61  200  limit=100 remaining=39 reset=51s
#62  200  limit=100 remaining=38 reset=51s
#63  200  limit=100 remaining=37 reset=51s
#64  200  limit=100 remaining=36 reset=51s
#65  200  limit=100 remaining=35 reset=51s
#66  200  limit=100 remaining=34 reset=51s
#67  200  limit=100 remaining=33 reset=51s
#68  200  limit=100 remaining=32 reset=51s
#69  200  limit=100 remaining=31 reset=51s
#70  200  limit=100 remaining=30 reset=51s
#71  200  limit=100 remaining=29 reset=51s
#72  200  limit=100 remaining=28 reset=51s
#73  200  limit=100 remaining=27 reset=51s
#74  200  limit=100 remaining=26 reset=51s
#75  200  limit=100 remaining=25 reset=51s
#76  200  limit=100 remaining=24 reset=51s
#77  200  limit=100 remaining=23 reset=51s
#78  200  limit=100 remaining=22 reset=51s
#79  200  limit=100 remaining=21 reset=51s
#80  200  limit=100 remaining=20 reset=51s
#81  200  limit=100 remaining=19 reset=51s
#82  200  limit=100 remaining=18 reset=51s
#83  200  limit=100 remaining=17 reset=51s
#84  200  limit=100 remaining=16 reset=51s
#85  200  limit=100 remaining=15 reset=51s
#86  200  limit=100 remaining=14 reset=51s
#87  200  limit=100 remaining=13 reset=51s
#88  200  limit=100 remaining=12 reset=51s
#89  200  limit=100 remaining=11 reset=51s
#90  200  limit=100 remaining=10 reset=51s
#91  200  limit=100 remaining=9 reset=51s
#92  200  limit=100 remaining=8 reset=51s
#93  200  limit=100 remaining=7 reset=51s
#94  200  limit=100 remaining=6 reset=51s
#95  200  limit=100 remaining=5 reset=51s
#96  200  limit=100 remaining=4 reset=51s
#97  200  limit=100 remaining=3 reset=51s
#98  200  limit=100 remaining=2 reset=51s
#99  200  limit=100 remaining=1 reset=51s
#100  200  limit=100 remaining=0 reset=51s
#101  429  limit=100 remaining=0 reset=51s retry-after=51s

200 × 100, 429 × 1
First 429 at request #101; retry after 51s.
```

### 25 POSTs: the write limit stops the 21st

The first 20 writes get 201. Requests 21 to 25 get 429, because the write limit is 20.

```text
> rate-limiter-challenge@1.0.0 demo:rate-limit
> tsx scripts/rate-limit-demo.ts --method POST --count 25

Sending 25 sequential POST requests as "globex" to http://localhost:3000

#1  201  limit=20 remaining=19 reset=38s
#2  201  limit=20 remaining=18 reset=38s
#3  201  limit=20 remaining=17 reset=38s
#4  201  limit=20 remaining=16 reset=38s
#5  201  limit=20 remaining=15 reset=38s
#6  201  limit=20 remaining=14 reset=38s
#7  201  limit=20 remaining=13 reset=38s
#8  201  limit=20 remaining=12 reset=38s
#9  201  limit=20 remaining=11 reset=38s
#10  201  limit=20 remaining=10 reset=38s
#11  201  limit=20 remaining=9 reset=38s
#12  201  limit=20 remaining=8 reset=38s
#13  201  limit=20 remaining=7 reset=38s
#14  201  limit=20 remaining=6 reset=38s
#15  201  limit=20 remaining=5 reset=38s
#16  201  limit=20 remaining=4 reset=38s
#17  201  limit=20 remaining=3 reset=38s
#18  201  limit=20 remaining=2 reset=38s
#19  201  limit=20 remaining=1 reset=38s
#20  201  limit=20 remaining=0 reset=38s
#21  429  limit=20 remaining=0 reset=38s retry-after=38s
#22  429  limit=20 remaining=0 reset=38s retry-after=38s
#23  429  limit=20 remaining=0 reset=38s retry-after=38s
#24  429  limit=20 remaining=0 reset=38s retry-after=38s
#25  429  limit=20 remaining=0 reset=38s retry-after=38s

201 × 20, 429 × 5
First 429 at request #21; retry after 38s.
```

### 75 GETs: the overall limit is used up, nothing rejected

These 75 reads come after the 25 writes in the same window, so together they reach the limit of 100 without going over it.

```text
> rate-limiter-challenge@1.0.0 demo:rate-limit
> tsx scripts/rate-limit-demo.ts --method GET --count 75

Sending 75 sequential GET requests as "globex" to http://localhost:3000

#1  200  limit=100 remaining=74 reset=15s
#2  200  limit=100 remaining=73 reset=15s
#3  200  limit=100 remaining=72 reset=15s
#4  200  limit=100 remaining=71 reset=15s
#5  200  limit=100 remaining=70 reset=15s
#6  200  limit=100 remaining=69 reset=15s
#7  200  limit=100 remaining=68 reset=15s
#8  200  limit=100 remaining=67 reset=15s
#9  200  limit=100 remaining=66 reset=15s
#10  200  limit=100 remaining=65 reset=15s
#11  200  limit=100 remaining=64 reset=15s
#12  200  limit=100 remaining=63 reset=15s
#13  200  limit=100 remaining=62 reset=15s
#14  200  limit=100 remaining=61 reset=15s
#15  200  limit=100 remaining=60 reset=15s
#16  200  limit=100 remaining=59 reset=15s
#17  200  limit=100 remaining=58 reset=15s
#18  200  limit=100 remaining=57 reset=15s
#19  200  limit=100 remaining=56 reset=15s
#20  200  limit=100 remaining=55 reset=15s
#21  200  limit=100 remaining=54 reset=15s
#22  200  limit=100 remaining=53 reset=15s
#23  200  limit=100 remaining=52 reset=15s
#24  200  limit=100 remaining=51 reset=15s
#25  200  limit=100 remaining=50 reset=15s
#26  200  limit=100 remaining=49 reset=15s
#27  200  limit=100 remaining=48 reset=15s
#28  200  limit=100 remaining=47 reset=15s
#29  200  limit=100 remaining=46 reset=15s
#30  200  limit=100 remaining=45 reset=15s
#31  200  limit=100 remaining=44 reset=15s
#32  200  limit=100 remaining=43 reset=15s
#33  200  limit=100 remaining=42 reset=15s
#34  200  limit=100 remaining=41 reset=15s
#35  200  limit=100 remaining=40 reset=15s
#36  200  limit=100 remaining=39 reset=15s
#37  200  limit=100 remaining=38 reset=15s
#38  200  limit=100 remaining=37 reset=15s
#39  200  limit=100 remaining=36 reset=15s
#40  200  limit=100 remaining=35 reset=15s
#41  200  limit=100 remaining=34 reset=15s
#42  200  limit=100 remaining=33 reset=15s
#43  200  limit=100 remaining=32 reset=15s
#44  200  limit=100 remaining=31 reset=15s
#45  200  limit=100 remaining=30 reset=15s
#46  200  limit=100 remaining=29 reset=15s
#47  200  limit=100 remaining=28 reset=15s
#48  200  limit=100 remaining=27 reset=15s
#49  200  limit=100 remaining=26 reset=15s
#50  200  limit=100 remaining=25 reset=15s
#51  200  limit=100 remaining=24 reset=15s
#52  200  limit=100 remaining=23 reset=15s
#53  200  limit=100 remaining=22 reset=15s
#54  200  limit=100 remaining=21 reset=15s
#55  200  limit=100 remaining=20 reset=15s
#56  200  limit=100 remaining=19 reset=15s
#57  200  limit=100 remaining=18 reset=15s
#58  200  limit=100 remaining=17 reset=15s
#59  200  limit=100 remaining=16 reset=15s
#60  200  limit=100 remaining=15 reset=15s
#61  200  limit=100 remaining=14 reset=15s
#62  200  limit=100 remaining=13 reset=15s
#63  200  limit=100 remaining=12 reset=15s
#64  200  limit=100 remaining=11 reset=15s
#65  200  limit=100 remaining=10 reset=15s
#66  200  limit=100 remaining=9 reset=15s
#67  200  limit=100 remaining=8 reset=15s
#68  200  limit=100 remaining=7 reset=15s
#69  200  limit=100 remaining=6 reset=15s
#70  200  limit=100 remaining=5 reset=15s
#71  200  limit=100 remaining=4 reset=15s
#72  200  limit=100 remaining=3 reset=15s
#73  200  limit=100 remaining=2 reset=15s
#74  200  limit=100 remaining=1 reset=15s
#75  200  limit=100 remaining=0 reset=15s

200 × 75
No request was rate limited.
```
