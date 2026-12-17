# Rate limiter challenge

An Express 5 + TypeScript API that stops one tenant from starving the others. Each client gets a per-minute budget set by its tier, writes are capped harder than reads, and a limited client learns which limit it hit and exactly when to retry. Limits live in a JSON file, not in code.

The full contract is [`specs/001-tenant-rate-limiting.md`](specs/001-tenant-rate-limiting.md), and the implementation design is [`specs/001-tenant-rate-limiting.design.md`](specs/001-tenant-rate-limiting.design.md). This README is the short version.

## Run it

Needs Node 22 or later and npm.

```bash
npm install
npm run dev                     # tsx with reload, on http://localhost:3000
# or
npm run build && npm start      # compiled, from dist/
```

| Variable            | Default                   | Meaning                            |
| ------------------- | ------------------------- | ---------------------------------- |
| `PORT`              | `3000`                    | Port to listen on                  |
| `RATE_LIMIT_CONFIG` | `config/rate-limits.json` | Path to the rate-limit config file |

Try it:

```bash
curl -i localhost:3000/health                      # 200, never limited
curl -i localhost:3000/api/globex/hello            # 200 with RateLimit-* headers
curl -i -X POST localhost:3000/api/globex/items \
  -H 'Content-Type: application/json' -d '{"name":"x"}'   # 201, counts as a write
curl -i localhost:3000/api/nope/hello              # 403, unknown client key
```

To watch the limiter work, send a burst with the demo script while the server runs. It prints each response's status and rate-limit headers, then a summary:

```bash
npm run demo:rate-limit -- --method POST --count 25            # globex's write limit is 20
npm run demo:rate-limit -- --method POST --count 25 --parallel # the limit holds under concurrency
npm run demo:rate-limit -- --client acme --count 510            # premium: 500 requests a minute
```

```text
#20  201  limit=20 remaining=0 reset=16s
#21  429  limit=20 remaining=0 reset=16s retry-after=16s

201 × 20, 429 × 5
First 429 at request #21; retry after 16s.
```

Flags: `--url` (default `http://localhost:3000`), `--client` (`globex`), `--method` (`GET`; any of `GET`, `HEAD`, `OPTIONS`, `POST`, `PUT`, `PATCH`, `DELETE`), `--count` (`25`) and `--parallel`. Counters persist for the whole window, so a second run in the same minute starts where the first left off.

Logs are JSON lines on stdout. Pipe them through `npx pino-pretty` to read them by eye.

## Configuration

`config/rate-limits.json` is read once at startup. **Changing it needs a restart.**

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

- `windowSeconds`: the length of every window. It must be a positive integer.
- `tiers`: any key is a tier name. Each tier sets two limits per window, both positive integers:
  - `all` counts every request.
  - `write` counts only `POST`, `PUT`, `PATCH` and `DELETE`.
- `clients`: each key is a client key, the path segment in `/api/<clientKey>/...`. Its `tier` must name a tier.

An invalid file stops the server before it listens. The process exits with code 1 and a message that names the field, the bad value and what was expected:

```text
Error: clients.acme.tier must be one of "standard", "premium", got "gold"
```

## API

| Method | Path                        | Success | Other statuses |
| ------ | --------------------------- | ------- | -------------- |
| GET    | `/health`                   | 200     | none           |
| GET    | `/api/:clientKey/hello`     | 200     | 403, 429       |
| POST   | `/api/:clientKey/items`     | 201     | 403, 429       |
| PUT    | `/api/:clientKey/items/:id` | 200     | 403, 429       |
| DELETE | `/api/:clientKey/items/:id` | 204     | 403, 429       |

The item routes are stubs that echo their input. They exist so the limiter has reads and writes to work on. `PATCH` has no route: it is counted as a write and then gets a 404.

Every limited response, allowed or rejected, carries headers from the [IETF RateLimit header fields draft](https://datatracker.ietf.org/doc/draft-ietf-httpapi-ratelimit-headers/):

| Header                | Value                                                                                        |
| --------------------- | -------------------------------------------------------------------------------------------- |
| `RateLimit-Limit`     | The max of the **most constraining** limit, the one with the least remaining                 |
| `RateLimit-Remaining` | What's left of that limit, never below 0                                                     |
| `RateLimit-Reset`     | Seconds until that limit's window ends, rounded up, at least 1                               |
| `RateLimit-Policy`    | Every limit that applied, e.g. `100;w=60;name="all", 20;w=60;name="write"`                   |
| `Retry-After`         | On 429 only ([RFC 6585](https://www.rfc-editor.org/rfc/rfc6585)), equal to `RateLimit-Reset` |

A rejected request gets `429` and says which limit it hit:

```json
{
  "error": "Too Many Requests",
  "message": "write limit of 20 requests per 60s exceeded for client globex",
  "limit": { "name": "write", "max": 20, "windowSeconds": 60 },
  "tier": "standard",
  "retryAfterSeconds": 42
}
```

An unknown client key gets `403` and `{"error":"Forbidden","message":"unknown client key \"nope\""}`, and nothing is counted. `/api/` with no key gets Express's 404.

## How a request flows

```text
request
  → request logger (pino-http)      assigns reqId; logs "request completed" when done
  → GET /health                     answered here, before anything below, so it's never limited
  → express.json()                  a malformed body gets 400 here, before anything is counted
  → resolveClient                   /api/:clientKey → client record in res.locals, or 403
  → rateLimit                       count, then allow with headers or answer 429
  → API router                      hello and item stubs
```

The modules, in `src/`:

| Module                                | Job                                                                 |
| ------------------------------------- | ------------------------------------------------------------------- |
| `app.ts`                              | `createApp()`: validates the config and mounts the chain above      |
| `server.ts`                           | Reads env and the config file, listens. The only place with I/O.    |
| `config/`                             | Parses and validates the config file into typed, branded values     |
| `clients/`                            | `ClientDirectory` (key lookup) and the `resolveClient` middleware   |
| `rate-limit/limit-names.ts`           | Read/write classification, and which limits apply                   |
| `rate-limit/rate-limit-store.ts`      | `RateLimitStore` interface and the in-memory fixed-window store     |
| `rate-limit/evaluate-limits.ts`       | Increment every applicable counter, then decide allowed or rejected |
| `rate-limit/rate-limit-response.ts`   | Header values and the 429 body                                      |
| `rate-limit/rate-limit-middleware.ts` | `rateLimit`: wires the pieces above to Express and logging          |
| `logging/`                            | The pino logger, the request logger and typed event lines           |
| `api/api-router.ts`                   | The stub routes                                                     |

The limiter reads the client through `getResolvedClient`, which throws if the resolver didn't run. So mounting the limiter in the wrong place gives a 500, never a silent free pass.

### The algorithm

- **Fixed window.** Each window is `windowSeconds` long and aligned to the clock: with 60 s windows, `00:00:59.999` is in one window and `00:01:00.000` starts the next.
- **One counter per client key and limit.** Each counter's store key is `client:<key>:<limit>`, so a write increments `all` and `write`, and a read increments only `all`.
- **Increment, then check.** This is the same shape as Redis `INCR`. A rejected request still uses up quota, so a client that keeps hammering keeps itself limited.
- **When more than one limit is exceeded,** the 429 reports the one whose window resets last, because retrying any sooner would fail anyway. If they reset together, it reports `write`, the more specific limit.
- **A window never moves backwards.** If the clock jumps back, requests keep counting against the newer window, and `Retry-After` is measured to that window's end. A backwards jump can't hand out fresh quota.

## Logging

Every line is one JSON object with `level` (a label such as `"warn"`), `time` (ISO 8601) and `msg`.

- **`request completed`:** one per request, with `req`, `res`, `responseTime` and `reqId`. The level is `info`, `warn` for 4xx (including 429) or `error` for 5xx. `/health` is not logged, so load-balancer probes don't flood the log. A request the client dropped is logged as `request aborted` instead.
- **Event lines** carry an `event` field and the request's `reqId`:

| Event                    | Level   | Fields                                                            |
| ------------------------ | ------- | ----------------------------------------------------------------- |
| `rate_limit.rejected`    | `warn`  | `clientKey`, `tier`, `limit`, `max`, `count`, `retryAfterSeconds` |
| `rate_limit.store_error` | `error` | `clientKey`, `error`                                              |
| `client.unknown_key`     | `warn`  | `clientKey`                                                       |

To see everything that happened to one request, filter by its `reqId`.

## Decisions

The [spec's decision table](specs/001-tenant-rate-limiting.md#decisions) has all of them. These are the ones that shape behavior:

| Decision                                                         | Why                                                                                                               |
| ---------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| The client key is a URL path segment, not a secret               | It keeps routes consistent and Express extracts it. URLs get logged, so it can't be a credential.                 |
| Unknown key → 403, nothing counted                               | Closes the "make up a key, get a fresh budget" bypass, and bounds memory to the configured keys.                  |
| Fixed window                                                     | Simplest, O(1) per counter, exact `Retry-After`, deterministic tests. The 2× boundary burst is the accepted cost. |
| Two limits per tier, `all` and `write`; writes count toward both | One mechanism covers both "per client" and "writes are more expensive". Classification is by HTTP method only.    |
| Increment, then check; rejected requests consume quota           | Atomic, matches Redis `INCR`, and doesn't reward hammering.                                                       |
| Report the exceeded limit that resets last                       | Retrying any earlier would fail anyway.                                                                           |
| An async `RateLimitStore` interface the project owns             | A Redis store can replace the in-memory one without touching the middleware.                                      |
| **Fail open** when the store errors                              | The limiter guards against abuse, not billing. A limiter outage must not become an API outage.                    |
| No rate-limit headers when failing open                          | Their absence tells the client that nothing was enforced.                                                         |
| Config validated inside `createApp`                              | An invalid config fails at startup with a clear message, and tests exercise the real parser.                      |
| pino and pino-http, with no wrapper                              | A standard, typed JSON logger, with request ids for free.                                                         |

## Known failure modes

Read this section before running more than one instance.

- **A restart wipes the counters.** Counts live in process memory. After a restart or deploy, every client starts a fresh window early.
- **N instances allow N× the limit.** Each instance has its own memory store, so behind a load balancer with 4 instances a standard client can make up to 400 requests a minute. A shared store fixes this (see [What changes with Redis](#what-changes-with-redis)).
- **The fixed window allows a 2× burst across a boundary.** A client can send 100 requests at `00:00:59` and 100 more at `00:01:00`, 200 in two seconds. A sliding window (log or counter) is the upgrade.
- **Memory grows with the number of client keys, and nothing is evicted.** Only configured keys reach the limiter (unknown keys get 403 first), so there are at most 2 counters per configured key and the total is bounded by the config. Anything that lets arbitrary keys through would unbound it: a directory backed by a large database, limiting by IP, or counting unknown keys. Any of those needs expiry, which a Redis store gets with `PEXPIRE`.
- **Client keys are spoofable and appear in logs.** The key is an identifier, not a credential. Anyone who knows `acme` can spend acme's budget, or exhaust it to lock acme out. Keys are also in every logged URL. Real authentication is out of scope.
- **While the store is down, nothing is limited.** That's the fail-open choice. Each failing request logs `rate_limit.store_error`. The in-memory store can't fail today; a shared store can.
- **Config changes need a restart.** There is no hot reload.
- **A 5xx request log line doesn't carry the error the route threw.** Without an error-handling middleware, the `request completed` line has pino-http's stand-in `err` ("failed with status code 500"), not the real error.
- **Express's own errors are answered with an HTML page, not JSON.** A malformed JSON body (400) and the 500 from a mis-mounted limiter get Express's default error page. Unless `NODE_ENV=production`, that page includes the stack trace and file paths. A final JSON error middleware that never sends the stack would fix it.
- **Only the exact URL `/health` is kept out of the request log.** `/health?probe=1` and `/health/` are logged like any other request.
- **Logs are written to stdout asynchronously.** They are flushed on a normal exit, but a hard kill (`SIGKILL`, out of memory) can lose the last few lines.

## What changes with Redis

The middleware depends only on `RateLimitStore.increment(key, windowMs, now)`, so a Redis store is a new class, not a rewrite:

- **A shared store.** Every instance counts in the same place, which removes the N× problem.
- **Atomic increments.** A Lua script, or `INCR` with `PEXPIRE` in a `MULTI`, keyed by window start, keeps "increment then check" atomic across instances. In memory it's atomic only because Node is single-threaded.
- **Server-side time.** Use Redis `TIME` (or let keys expire by TTL) instead of each instance's clock, so clock skew between instances can't split or stretch windows.
- **Expiry.** `PEXPIRE` bounds memory without an eviction policy of our own.
- **A circuit breaker.** After repeated store failures, fall back to a local `MemoryFixedWindowStore` (per-instance limits) instead of failing fully open. That's the answer to a long Redis outage.

## Left out of this proof of concept

- Per-route limit overrides (e.g. a stricter login endpoint)
- Hot reload of the config file
- Real authentication; the client key is a spoofable identifier
- Sliding window, token bucket or cost-weighted requests
- Limiting by IP or `X-Forwarded-For`
- Metrics endpoints
- An error-handling middleware that records a route's thrown error on the request log
- A JSON error response for errors Express handles itself (malformed body, wiring 500)
- Keeping `/health` variants (`/health?probe=1`, `/health/`) out of the request log
- A circuit breaker around the store
- A shared store (Redis), and tests of multi-instance behavior

## Development

```bash
npm run check        # the quality gate: format, typecheck, lint, duplication, tests with coverage, CRAP
npm test             # Vitest with coverage (fails below 95%)
npm run test:watch
npm run format       # Prettier
npm run lint:fix
```

- Tests are in `test/`, mirroring `src/`.
  - Each acceptance criterion in the spec has one integration test named `AC-n: <title>`.
  - Tests inject a `FakeClock`, a `LogCapture` and a `FailingStore` instead of sleeping or mocking modules.
- [`CLAUDE.md`](CLAUDE.md) has the code metrics and conventions.
- [`docs/agent-interaction-log.md`](docs/agent-interaction-log.md) records how the project was built with agents.

### Agentic Workflow and Corrections made during Development

This app uses a slightly trimmed-down version of techniques I've used in other projects, backed by my research in agentic workflows. For starters, the CLAUDE.md file has some basic instructions taken from Akita's Clean Code for Agents. It describes code style, TDD, comments, and is tailored for TypeScript. It also defines code metrics that must be enforced, and these metrics are executed from package.json scripts. Providing clear code metrics for code quality, strictly enforces coding standards that the agent cannot get around and helps prevent 'ai-slop'.

**Skills**

- `create-spec` -- this skill generates the feature spec with a set of acceptance criteria used during development to ensure completion. I used Matt Pocock's `grill-me` skill to elicit questions about what should be built. This is where I did most of the agent direction, though a few things did leak through.
- `create-design` -- this skill created the architecture design for the feature. It includes a sequence diagram, lists the components needed and the types used. It also mapped the acceptance criteria to specific components to make sure all are met. It used the `typescript-advanced-types` skill to leverage TypeScript's type checking to its fullest.
- `implement-spec` -- this is the skill that describes how implementation should be done. It consists of two loops.
  - The inner loop directs the agent to complete the tasks in a test-driven-development workflow, where tests are written first and must fail for the right reason, implementation, then refactoring.
  - Once the outer loop is done, it goes through a series of quality gates to check for errors and completeness
    - Run Anthropic's `code-simplifier` agent to look for further code clean ups, reducing AI slop further
    - Run Anthropic's `code-review` skill to look for bugs, any major findings must be fixed following the TDD loop.
    - All acceptance criteria must have an integration or e2e test to verify completion and they must all pass.
    - Run a mutation sweep to make sure the tests adequately cover the code.
    - The project's code quality checks are met and formatting is complete.

**Corrections**

I didn't have to make too many corrections once I got through the first couple of rounds. To start off, when I had an empty project, I told Claude what I was building and it tried to complete it in one-shot. I had to stop it and tell it I only wanted a project shell.

There were a few corrections when creating the skills, I tested them before starting, and corrected a couple of things. During the specification phase it prompted me with about 20 questions and my answers directed most of the output from there. One thing that escaped the spec and design was grouping multiple clients under a single org and applying rate limits at the org level, not the client level. It made it through the spec because it had incorporated it into another question, instead of being separate. After that slice was implemented, I asked what it was and then made the correction. I also corrected the skill so it wouldn't happen again. [Agent Interaction Log](./docs/agent-interaction-log.md) has the full log interaction.

It tried to mark one of the acceptance criteria as done without an integration test. It was the first slice, and my guess is the full AC would have been covered before we were done, but I corrected at this point anyway just to understand where the discrepancy came from and update the specs to prevent it from happening again.
