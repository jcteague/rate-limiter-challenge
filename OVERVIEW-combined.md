# Rate limiter challenge: overview

An Express 5 + TypeScript API that stops one tenant from starving the others. Each client gets a per-minute budget set by its tier. Writes are capped harder than reads. A limited client gets a `429` that says which limit it hit and when to retry. Limits live in a JSON file, not in code.

- Repository: <https://github.com/jcteague/rate-limiter-challenge>
- Full contract: [`specs/001-tenant-rate-limiting.md`](specs/001-tenant-rate-limiting.md)
- Implementation design: [`specs/001-tenant-rate-limiting.design.md`](specs/001-tenant-rate-limiting.design.md)
- API, configuration, decisions and known failure modes: [`README.md`](README.md)

## Section A: Architecture & Trade-offs (300–500 words)

The rate limiter uses a fixed window and counts how many requests are made within that window. The counts are kept in memory and track read and write requests made by each client. To identify the client, it assumes the URL contains a client identifier. The algorithm has limits: it only counts requests within a fixed time window, so it doesn't handle spikes at a window boundary well (a client can send 100 requests at `00:00:59` and 100 more at `00:01:00`). But it isn't memory intensive, so for an in-memory implementation it makes sense.

**What the alternatives cost.** I measured each algorithm's memory in Node 24, using the same `Map`-of-objects layout as the in-memory store, over 10,000 counters:

| Algorithm              | State per counter                        | Bytes per counter | Per standard client (`all` + `write`) | 10,000 standard clients |
| ---------------------- | ---------------------------------------- | ----------------- | ------------------------------------- | ----------------------- |
| Fixed window (built)   | window start, count                      | ~170              | ~340 B                                | ~3.3 MB                 |
| Sliding-window counter | window start, previous and current count | ~175              | ~350 B                                | ~3.4 MB                 |
| Token bucket           | tokens, last refill time                 | ~180              | ~360 B                                | ~3.5 MB                 |
| Sliding-window log     | one timestamp per request in window      | ~960 at 100/min   | ~1.3 KB                               | ~13 MB                  |

A premium client's log (500 and 100 timestamps) costs about 5 KB, roughly 15× a fixed-window client. So the sliding-window **counter** removes most of the boundary burst at almost no extra memory, and it's the upgrade I'd make. Only the sliding-window **log** is expensive. Its real danger is out-of-memory: this design counts rejected requests too, so a log would grow with every request a client hammers in, not just up to its limit. That's why I wouldn't use a log here.

**The highest-risk assumption** is that the client key in the URL identifies who is calling. It's an identifier, not a credential: anyone who knows `acme` can spend acme's budget, or use it up to lock acme out. Every other guarantee (per-client fairness, tiers, the 403 for unknown keys) rests on it. If clients can't be trusted to send their own key, the limiter has to key on an authenticated identity (an API key or token) instead, which is a change to the resolver middleware, not the limiter.

## Section B: Production Readiness Plan

Most production ready issues come from the in-memory storage of the requests. These are only for one server, you would normally have multiple servers running in production, so each server is tracking requests to it, not for all. The other issue with the in-memory storage is the request counts would get lost on a server restart. Using a persistent storage for all servers would eliminate these problems.

There should be more diagnostic logging. If there are issues in production, there isn't enough information being logged to troubleshoot them.

**How I'd know the limiter is doing its job.** These are what I'd watch in the first week. The first three can be built today as log-based metrics in whatever platform collects the JSON logs (Datadog, Loki and so on), because the app already writes the events:

| Metric                                  | Recorded from                                              | Why it matters                                                                                |
| --------------------------------------- | ---------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| 429 rate per client, tier and limit     | `rate_limit.rejected` event (`clientKey`, `tier`, `limit`) | The limiter's main output. A well-behaved client being limited means the tier is set too low. |
| Fail-open rate                          | `rate_limit.store_error` event                             | Any non-zero value means limits weren't enforced for those requests.                          |
| Unknown-key rate                        | `client.unknown_key` event                                 | Misconfigured clients, or someone guessing keys.                                              |
| p99 latency added by resolver + limiter | Not recorded yet                                           | The limiter runs on every API request, so it must stay cheap.                                 |
| Counter entries in the store            | Not recorded yet                                           | The early warning for memory growth, before heap alerts fire.                                 |

The first thing I'd instrument when metrics are back in scope is a Prometheus `/metrics` endpoint (`prom-client`) with a latency histogram around the resolver and limiter, and a gauge of store entries. Those are the two numbers the logs can't give.

If you moved to a persistent store, you would need more resilience in the rate limit store in case the storage service goes down and decide what the server should do if the rate limit data is unavailable. I started to go down a route of allowing requests to succeed, but use a circuit breaker to turn off the service if the rate limiting data doesn't come up quickly. I backed out and decided to describe that here.

**What I'd change with more time.**

- A sliding-window counter to remove the boundary burst, with a Redis store behind it.
- A circuit breaker that falls back to the local memory store during a long Redis outage, instead of failing fully open.
- Per-route overrides, such as a stricter limit on a login endpoint.
- Tighter client selection tools, such as specific headers or ip ranges. Today the client key is a spoofable identifier.
- Skills need evaluations so you can continue to improve them and verify the improvements work. I only smoke tested them.

### Agentic Workflow and Corrections made during Development

This app uses a slightly trimmed-down version of techniques I've used in other projects, backed by my research in agentic workflows. For starters, the CLAUDE.md file has some basic instructions taken from Akita's Clean Code for Agents. It describes code style, TDD, comments, and is tailored for TypeScript. It also defines code metrics that must be enforced, and these metrics are executed from package.json scripts. Providing clear code metrics for code quality, strictly enforces coding standards that the agent cannot get around and helps prevent 'ai-slop'.

This setup works well in a team environment, with repeatable skills.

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

There were a few corrections when creating the skills, I tested them before starting, and corrected a couple of things. During the specification phase it prompted me with about 20 questions and my answers directed most of the output from there.

**The clearest case of catching an unrequested decision:** one thing that escaped the spec and design was grouping multiple clients under a single org and applying rate limits at the org level, not the client level. It made it through the spec because it had incorporated it into another question, instead of being separate. After that slice was implemented, I asked what it was and then made the correction. I also corrected the skill so it wouldn't happen again. [Agent Interaction Log](./docs/agent-interaction-log.md) has the full log interaction.

It tried to mark one of the acceptance criteria as done with a unit test instead of an integration test. It was the first slice, and my guess is the full AC would have been covered before we were done, but I corrected at this point anyway just to understand where the discrepancy came from and update the specs to prevent it from happening again.

Several things were caught by the quality gates that were brought to my attention and I made the decision on how to proceed:

1. Two bugs that broke fail-open on store errors (code review, slice 6). When the store fails, the limiter is meant to log the error and let the request through. The review found that logging the error could itself throw: JSON.stringify throws on a BigInt or a circular object, and util.inspect can throw too. When that happened, the request ended in an error instead of going through. Each one was fixed test-first. This bug was in the safety path I chose on purpose and would only show up during a real outage.
2. Aborted requests were hidden in the logs. Claude had renamed pino-http's request aborted line to request completed to match the spec's wording. The review pointed out that this makes requests the client dropped look like requests that finished. The spec didn't say which was right, so it stopped and asked. I chose to keep request aborted and update the spec.
3. Test levels were defined differently in different places (review gate, slice 1). After AC-25 was fixed, each review run found another place in the skills that described @integration and @e2e slightly differently. On the third run, the skill's stopping rule halted the work and brought it to my attention.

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
