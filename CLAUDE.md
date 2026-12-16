# CLAUDE.md

Sample Express + TypeScript app that demonstrates rate-limiting middleware.
It is portfolio code for a job interview, so it should read cleanly and every behavior should be tested.

## Commands

- Use npm (`package-lock.json`), never pnpm or yarn.
- `npm run check` is the quality gate. Run it before calling any task done. It runs, in order:
  1. `npm run format:check`: Prettier.
  2. `npm run typecheck`: `tsc --noEmit`.
  3. `npm run lint`: ESLint with typescript-eslint `strictTypeChecked`, plus the code metrics below.
  4. `npm run check:duplication`: jscpd.
  5. `npm test`: Vitest with V8 coverage. Fails below 95% lines, branches, functions or statements. Writes `coverage/`.
  6. `npm run check:crap`: fallow's health check on that coverage.
- `npm run check:coverage -- <base>` (e.g. `origin/main`) checks coverage of changed code.
  - Run it after `npm test`, before opening a pull request.
- `npm run check:mutation -- --base <base>` runs fallow's mutation sweep on changed code and fails below a 100% score or 100% mutant coverage. Not part of `npm run check` because it runs the suite once per mutant.
- `npm run format` and `npm run lint:fix` apply fixes automatically. `npm run test:watch` runs tests in watch mode.
- `npm run build` compiles `src/` to `dist/`.
- `npm run dev` runs the server with reload (tsx). The port comes from `PORT` (default 3000).
- There are two TypeScript installs. Don't merge them or "fix" the aliases:
  - TS 7 (`typescript-7`, aliased from `typescript@7`) compiles and typechecks.
    - Scripts call it by path (`node_modules/typescript-7/bin/tsc`) because `.bin/tsc` collides with the TS 6 compat package's bundled `tsc`.
  - `typescript` is aliased to `@typescript/typescript6`. typescript-eslint needs the TS 6 JS API, which TS 7 doesn't ship.
- Never lower a threshold or disable a lint rule to get a change through. Fix the code or add tests.
- `src/server.ts` is excluded from coverage because it only opens a port. Keep logic out of it.

## Code metrics

| Metric | Threshold | Check |
| --- | --- | --- |
| Cyclomatic complexity | 10 per function | `complexity`, ESLint block `foundations`. Error |
| Cognitive complexity | 15 per function | `sonarjs/cognitive-complexity`, block `foundations`. Error |
| Function length | 40 lines; not applied to test files | `max-lines-per-function`, block `foundations`. Error |
| File length | 250 lines | `max-lines`, block `foundations`. Error |
| Nesting depth | 3 | `max-depth`, block `foundations`. Error |
| Parameters | 3 (use an options object beyond that) | `max-params`, block `foundations`. Error |
| Suppressions | Each names its rule and gives its reason after `--`. None is left unused. `no-restricted-imports`, which carries the architecture checks, cannot be suppressed. No `@ts-ignore` or `@ts-nocheck` | Block `foundations: suppressions`. Error |
| Duplicated blocks | 50 tokens; 150 in test files, measured apart | `npm run check:duplication` (jscpd), part of `npm run check` |
| Mocks of our own code | None. Inject a named fake instead of `vi.mock("./…")` | `no-restricted-syntax`, block `L4`. Warning while L4 is leading |
| Coverage of new code | 95% of the lines and of the branches a pull request changes | `npm run check:coverage -- <base>`, on the coverage `npm test` writes (Vitest's V8 provider) |
| CRAP score | 30 per function | `npm run check:crap`: fallow's health check on that coverage, with ESLint's cyclomatic and cognitive limits, in `.fallowrc.json` |
| Mutation score | No mutant survives in changed code without being killed or listed as equivalent with its reason | `npm run check:mutation -- --base <base>`: fallow's mutation testing. Equivalent mutants go in `specs/NNN-<slug>.mutation-verdicts.json` |
| Dependency cycles | None | Not automated yet. fallow is chosen |
| Unused exports and dead code | None | Not automated yet. fallow is chosen |

- Line counts skip blank lines and comments.
- The cyclomatic and cognitive limits live in both `eslint.config.js` and `.fallowrc.json`. Change them together.
- `src/` must not import from `test/` or `scripts/` (`no-restricted-imports`, block `architecture`).

## Structure

- `src/app.ts`: `createApp()` builds the Express app. Don't call `listen` here.
- `src/server.ts`: the only entry point that opens a port.
- `test/`: `*.test.ts` files mirror the `src/` and `scripts/` paths.
- `specs/`: feature specifications made with the `create-spec` skill (`NNN-<slug>.md`).
  - Each `@AC-n` scenario becomes one test, named `"AC-n: <scenario title>"`.
  - Implement only specs with `Status: Ready`.
  - A spec's implementation design sits next to it as `NNN-<slug>.design.md`, made with the `create-design` skill: components, types, interactions and build order. The spec is the contract; if the two disagree, the spec wins.
- `docs/agent-interaction-log.md` is the curated log of how this project was built with agents. Update it only with `/log-session`.
  - `docs/agent-prompts.jsonl` is the raw prompt record. A `UserPromptSubmit` hook (`.claude/hooks/capture-prompt.sh`) appends to it. Never edit it by hand.
- `scripts/`: tooling for the quality gate (e.g. `check-changed-coverage.ts`). Same rules as `src/`.
- One responsibility per module. Group code by feature (e.g. `src/rate-limit/`), not by kind (`utils/`, `helpers/`).
- Middleware is a factory function that takes options and returns an Express `RequestHandler`.
- Hide third-party libraries (e.g. Redis clients) behind a small interface the project owns.

## Code style

- Functions: aim for 4–20 lines. 40 is the hard limit.
- Files: aim for under 200 lines. 250 is the hard limit.
- Use early returns instead of nested `if`s. Nest at most 3 levels.
- Give things specific, greppable names. Avoid `data`, `process`, `handler`, `Manager`, `Service`, `utils`.
  - Aim for names that get fewer than 5 grep hits in the codebase.
- Inject dependencies (clock, store, config) through function parameters or constructors, never through module globals.
  - Inject time as `now: () => number` so tests never sleep or use real timers.
- Each config value lives in exactly one named constant or options object.
- Error messages include the bad value and what was expected.
  - Example: `` `windowMs must be a positive integer, got ${windowMs}` ``

## TypeScript

- Keep `strict` and `noUncheckedIndexedAccess` on. Don't loosen `tsconfig.json`.
- No `any`. Use `unknown` and narrow it. No non-null `!` assertions, and no `as` casts except at proven boundaries.
- Exported functions declare explicit parameter and return types.
- Describe object shapes with `type` or `interface`. Avoid `Record<string, any>` and similar catch-all maps.
- Model variants as discriminated unions, not optional-field soup.
- Use `readonly` for options and config objects.
- Mark type-only imports with `import type`.
- The project is ESM (`"type": "module"`, NodeNext), so relative imports end in `.js`.
- Prefer named exports. No default exports.
- Express 5: async handlers may throw, because rejected promises reach the error handler. Don't wrap them in try/catch just to call `next(err)`.

## Comments

- Write why, not what. Never write comments that restate the code.
- Exported functions get a TSDoc block giving the intent and one `@example`.
- Keep existing comments when refactoring; don't prune them.
- When code exists because of a specific bug or upstream constraint, cite the issue, commit SHA or spec in a comment.
  - Example: RFC 6585 for 429; the IETF RateLimit header draft.

## Tests

- Write the test first (TDD).
- Every new function gets a test, and every bug fix gets a regression test.
- Tests follow F.I.R.S.T.: fast, independent, repeatable, self-validating, timely.
  - No sleeps, no external network, no shared mutable state between tests. An `@e2e` test's HTTP to its own server on localhost isn't external.
- Test behavior at its test level (below). Default to `@integration`.
- Fake external I/O with named fake classes (e.g. `FakeClock`, `InMemoryStore`), not inline stubs.
- Coverage: 95% overall, and 95% of the lines and branches each change touches (see Code metrics).

### Test levels

This is the single definition of test levels. Specs and skills point here; don't restate it elsewhere.

| Level | Runs | The one action (Gherkin **When**) | May assert |
| --- | --- | --- | --- |
| `@integration` (default) | In-process: the app built by `createApp()` with injected fakes (`FakeClock`, `InMemoryStore` and so on). Never `server.ts`, env vars or the filesystem. Requests go through `supertest`; the port it opens for itself doesn't make a test e2e. | A client request, or a call to `createApp` | HTTP status, headers and body; structured log lines; `createApp` throwing |
| `@e2e` | The real server process: `server.ts` started as a child process with its env vars and files, on an ephemeral port, spoken to over real HTTP. | A client request, or starting the server | HTTP status, headers and body; log lines the process writes; the process's exit code and stderr |

- What separates the levels is in-process `createApp()` versus the real server process, not whether a port is open.
- Choose `@e2e` only when the behavior can't be proved in-process: env-var or file configuration, real sockets or concurrency across connections, or several instances sharing a store. Give the reason in the scenario's description line.
- Never assert internal state, private functions or store contents, at either level.
- Set up state the way the level allows (requests, or config passed to `createApp`), never by seeding internals.

## HTTP / rate-limiting conventions

- Rejected requests return `429 Too Many Requests` with a `Retry-After` header and a JSON error body.
- Every limited response carries limit, remaining and reset information in its headers.
- Edge cases need explicit handling and tests:
  - the window boundary
  - concurrent requests
  - a missing client key
  - clock skew
  - store failure (decide whether to fail open or fail closed, and document why)

## Logging

- Log structured JSON for diagnostics.
- Plain text is acceptable only for human-facing startup messages.
