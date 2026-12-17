# Rate limiter challenge: README

Repository: <https://github.com/jcteague/rate-limiter-challenge>

## Section A: Architecture & Trade-offs

**Algorithm.** The rate limiter uses a fixed window and counts how many requests each client makes within that window (60 seconds by default). Each request increments its counters first and is then checked against the limits, the same shape as Redis `INCR`. The counts are kept in memory. To identify the client, it assumes the URL contains a client identifier: `/api/<clientKey>/...`.

**What it handles well.** Steady overuse is cut off at exactly the configured number. Concurrent requests can't slip past the limit, because each increment is a read and write with no `await` in between. A limited client gets a 429 that names the limit it hit, with `Retry-After`. It isn't memory intensive, so for an in-memory implementation it makes sense.

**Where it breaks down.** It doesn't handle spikes at a window boundary well: a client can send 100 requests at `00:00:59` and 100 more at `00:01:00`. Counts are lost on restart and aren't shared between servers (see B1).

**What the alternatives cost.** I measured each algorithm's memory in Node 24, using the same `Map` layout as the store, over 10,000 counters:

| Algorithm              | Per standard client | 10,000 standard clients |
| ---------------------- | ------------------- | ----------------------- |
| Fixed window (built)   | ~340 B              | ~3.3 MB                 |
| Sliding-window counter | ~350 B              | ~3.4 MB                 |
| Token bucket           | ~360 B              | ~3.5 MB                 |
| Sliding-window log     | ~1.3 KB             | ~13 MB                  |

The sliding-window counter removes most of the boundary burst at almost no extra memory, so it's the upgrade I'd make. Only the log is expensive, and here it's dangerous: rejected requests count too, so a log would grow with every request a client hammers in.

**How per-client and per-endpoint limits interact.** Counters are per client key, and the client's tier sets the limits. The endpoint dimension is the method: each tier has an `all` limit for every request and a stricter `write` limit for `POST`, `PUT`, `PATCH` and `DELETE`. A write counts toward both, so a standard client gets 100 requests a minute, of which at most 20 can be writes. The headers report the limit with the least remaining. When a request exceeds both, the 429 reports the one that resets last, since retrying sooner would fail anyway.

**The highest-risk assumption** is that the client key identifies the caller. It's an identifier, not a credential: anyone who knows `acme` can spend acme's budget. If that's wrong, the resolver has to key on an authenticated identity instead.

**What I'd change with more time.**

- A sliding-window counter, with a Redis store behind it.
- A circuit breaker that falls back to the local memory store during a long Redis outage.
- Per-route overrides, such as a stricter login limit.
- Tighter client identification, such as API keys. Today the key is spoofable.

## Section B: Production Readiness Plan

### B1: Failure Modes & Scaling Plan

**1. Process restart.** The counts are in memory, so they're lost on restart and every client gets a fresh quota. At worst a client gets about 2× its limit across a restart. That's acceptable for a limiter that protects against noisy neighbours, not billing. It isn't acceptable if deploys are frequent or a crash loop can be triggered from outside.

**2. Multiple servers.** You would normally run multiple servers in production, so each server only tracks the requests sent to it, not all of them. N servers allow up to N× the limit. The fix is a shared store such as Redis, with atomic increments (`INCR` and `PEXPIRE`, or a Lua script) and Redis `TIME` as the clock, so skewed server clocks can't split windows. A shared store needs resilience in case it goes down. I started down the route of allowing requests to succeed, with a circuit breaker if the store doesn't come back quickly, then backed out and described it here.

**3. Memory growth.** Each client has at most two counters, about 340 bytes, and unknown keys get a 403 before anything is counted. So memory is bounded by the config file: 10,000 clients is about 3.3 MB. It becomes dangerous when the key set is unbounded, such as limiting by IP, because counters are never evicted. A gauge of store entries against configured clients catches that first, well before heap alerts. Redis key expiry is the fix.

**Monitoring in week one.** From events the app already logs: the 429 rate per client and limit (`rate_limit.rejected`), the fail-open rate (`rate_limit.store_error`) and unknown keys (`client.unknown_key`). The first thing I'd instrument is a `/metrics` endpoint with the limiter's p99 latency and that store-entry gauge.

### B2: Required reasoning question

<!-- Answer without AI assistance: a scenario where an AI coding assistant gives a plausible but incorrect answer for this problem, what the incorrect output would look like, and how you would catch it before acting on it. -->

When it implemented the request count limit, it used `Promise.resolve` instead of an `async` request, making it a synchronous request.  It did so to avoid a linting suppression. If it failed it would have thrown an exception and bypassed the 'fail-open' requirements I set.  The issue was found in one of the quality gates and brought to my attention and I corrected it.
When it implemented the request count limit, it used `Promise.resolve` instead of an `async` request, making it a synchronous request.  It did so to avoid a linting suppression. If it failed it would have broken the contract that errors are supposed to arrive as rejections.  The issue was found in one of the quality gates and brought to my attention and I corrected it.

## Section C: AI Usage Log

I built this with Claude Code, through three skills I wrote: `create-spec` (interviews me one question at a time and writes Given/When/Then acceptance criteria), `create-design` (components, types and build order) and `implement-spec` (test-first, then gates for code review, mutation testing and the quality checks in `CLAUDE.md`). The [full interaction log](https://github.com/jcteague/rate-limiter-challenge/blob/main/docs/agent-interaction-log.md) has every redirect.

### 1. Per-org counting slipped into the spec

- **What I asked:** to interview me until the spec was complete. One question was whether the client key is an identifier or a credential.
- **What it gave me:** a recommendation that the key is an identifier, with "counters are keyed by org" folded into the same question. I answered yes to the identifier part.
- **What I did, and why:** rejected it. After that slice was implemented, I asked where per-org came from. Nothing in the requirements asked for it, so limits count per client key. I also changed the skill to ask one decision per question, so a bundled answer can't let an unrequested choice through again.

### 2. An acceptance criterion marked done with a unit test

- **What I asked:** to implement the first slice, config parsing.
- **What it gave me:** passing tests, but the acceptance criterion for "an invalid config fails at startup", tagged as an integration test, called the parser directly.
- **What I did, and why:** changed it. `createApp` now validates the config, so the test goes through the real app. The full criterion would probably have been covered later, but I wanted to understand the discrepancy. The skills described test levels differently, so they're now defined once, in `CLAUDE.md`.

### 3. A rename that hid aborted requests

- **What I asked:** to implement the logging slice.
- **What it gave me:** pino-http's `request aborted` line renamed to `request completed`, to match the spec's wording. Its own code review flagged that this makes dropped requests look finished, and it stopped to ask.
- **What I did, and why:** rejected the rename and updated the spec. An operator needs to tell a dropped request from a finished one.

### 4. Fail-open could itself fail

- **What I asked:** to implement the middleware slice, where a store error is logged and the request let through.
- **What it gave me:** working fail-open code. The code review then found that describing the error could throw: `JSON.stringify` throws on a BigInt or a circular object, and `util.inspect` can throw too.
- **What I did, and why:** kept the review's fix, made test-first: a fixed message stands in when the error can't be described. The bug was in the safety path I chose on purpose, and it would only have shown up during a real outage.
