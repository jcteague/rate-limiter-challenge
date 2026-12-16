---
name: create-spec
description: Define a specification for a new feature of this app by interviewing the user until it is complete, then write it to specs/ with Given/When/Then acceptance criteria that convert directly into integration or e2e tests. Use when the user wants to spec, define, scope or write requirements or acceptance criteria for a new feature, endpoint, middleware option or behavior change, or types /create-spec.
argument-hint: "[one-line feature description]"
---

# Create spec

Produce one specification file, `specs/NNN-<feature-slug>.md`, that is complete enough to implement and test without further questions. The acceptance criteria are the contract: each scenario becomes exactly one test.

**Never implement the feature in this skill.** The output is the spec only.

## 1. Gather facts first

Facts are yours to find, never the user's. Before asking anything, read:

- `CLAUDE.md`: conventions, rate-limiting edge cases, code metrics.
- `specs/`: existing specs, for numbering, overlap and terms already defined.
- `src/` and `test/`: current routes, middleware, options and test style.

If `$ARGUMENTS` is empty, ask for a one-line description of the feature, and nothing else in that message.

## 2. Interview with `grilling`

Call the Skill tool with `grilling`, giving it the feature description and the facts you gathered.

- If `grilling` is not available, stop. Tell the user to install it with `! npx skills add mattpocock/skills@grilling`, and wait.
- Use the design tree below to seed the interview.
- Give a recommended answer for every question, grounded in the code and in `CLAUDE.md`.
- Don't answer decisions yourself.

Seed the design tree with these branches. Skip a branch only when it plainly doesn't apply, and say so.

1. **Outcome**: who benefits, and what they can do afterwards that they can't today.
2. **Behavior**: the main flow, step by step, with concrete numbers (limits, windows, counts).
3. **Interface**:
   - routes, methods, request and response shapes
   - status codes and headers
   - middleware options and their defaults and validation
4. **Errors**:
   - invalid configuration (what error, with the bad value)
   - invalid requests
   - dependency or store failure: fail open or fail closed
5. **Edge cases** from `CLAUDE.md`: the window boundary, concurrent requests, a missing client key, clock skew, store failure.
6. **Observability**: what gets logged (structured JSON), what headers expose.
7. **Scope**: what is explicitly out of scope, and what is deferred to a later spec.
8. **Test level**: for each behavior, whether an integration test can prove it or it needs e2e (see below).

## 3. Write the spec

Copy `template.md` (next to this file) to `specs/NNN-<feature-slug>.md`:

- `NNN` is the next free three-digit number in `specs/`.
- The slug is kebab-case.

Then fill every section from the interview. Write the acceptance criteria by the rules below.

## 4. Review the criteria with the user

Show the acceptance criteria and run one more `grilling` round on gaps, asking:

- Which behavior from the interview has no scenario?
- Which scenario can't be observed through HTTP, headers, the body or logs?
- Which outcome depends on real time?
- Which values are vague ("quickly", "a few", "too many")?

Revise the spec, then ask the user to confirm it. Only after they confirm, set `Status: Ready` and list `Open questions` as "None". Until then, keep `Status: Draft` and list every unresolved question.

## Acceptance criteria rules

Write each criterion as a Gherkin scenario in a fenced `gherkin` block, in **Given / When / Then** order:

- **Given**: the starting state and configuration, with concrete values.
- **When**: exactly one action by the client.
- **Then**: the observable outcome. Add more outcomes with **And**.

Every scenario must:

- **Have an ID and a test level.** Tag it `@AC-<n>` plus `@integration` or `@e2e`. The test name is the scenario title, so the test can be traced back: `it("AC-3: rejects the 6th request in a window with 429")`.
- **Assert observable behavior only**: status code, headers, response body, or a structured log line. Never internal state, private functions or store contents.
- **Be deterministic.**
  - Time comes from the injected clock: "Given the clock reads 2026-01-01T00:00:00Z" and "When the clock advances 60 seconds".
  - No sleeps, no "eventually".
- **Use concrete values**: exact limits, header names and values, and JSON bodies.
- **Test one behavior.**
  - Use `Scenario Outline` with an `Examples` table for variations of the same rule.
  - Use a `Background` block for setup shared by every scenario in the feature.
- **Cover every outcome:** at least the happy path, each error path, and each applicable edge case from `CLAUDE.md`.

### Test level

| Level | Use when | How the test runs |
| --- | --- | --- |
| `@integration` | The behavior is visible through one app instance in one process. This is the default. | `supertest` against `createApp()` with injected fakes (`FakeClock`, `InMemoryStore`); no port. |
| `@e2e` | The behavior needs a real listening server: real sockets, real concurrency across connections, process configuration from env vars, or several app instances sharing a store. | The server starts on an ephemeral port and requests go over real HTTP. |

Prefer `@integration`. Choose `@e2e` only when the scenario cannot be proved without a real server, and give the reason in the scenario's description line.

### Example

```gherkin
@AC-2 @integration
Scenario: Rejects requests over the limit with 429 and Retry-After
  Given the limiter allows 5 requests per 60 seconds per client IP
  And the clock reads 2026-01-01T00:00:00Z
  And client 203.0.113.7 has made 5 requests to GET /api/hello
  When client 203.0.113.7 sends GET /api/hello
  Then the response status is 429
  And the "Retry-After" header is "60"
  And the body is {"error": "Too Many Requests"}
```

## Done when

- The spec file exists, follows the template, and has `Status: Ready`.
- Every behavior from the interview has at least one scenario, and every scenario follows the rules above.
- `Open questions` is "None", and the user has confirmed the spec.
