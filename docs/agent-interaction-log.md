# Agent interaction log

This log records how this project was built with an AI coding agent (Claude Code).
It covers what was asked, what the agent did, and where the developer redirected it.
The entries are in session order.

**Legend:** 🧭 = the developer redirected the agent · 🔍 = the developer checked the agent's work or understanding

## Summary of redirects

| #   | Agent's move                                                                                                                                                    | Developer's redirect                                                                                       | Outcome                                                                                                               |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| 1   | Opened with four up-front design questions: stack, algorithm, storage and challenge prompt                                                                      | Rejected the questionnaire: "just start with setting up the project using TypeScript and Express"          | Work became incremental: scaffold first, decide design later                                                          |
| 2   | Downgraded TypeScript 7 → 6 on its own, because typescript-eslint doesn't support TS 7                                                                          | "Move back to TypeScript 7, I want to use ESLint for code quality metrics"                                 | Kept both: TS 7 compiles, and a TS 6 compatibility package serves typescript-eslint                                   |
| 3   | Chose its own lint limits: complexity 8, 3 params, depth 2, 20-line functions as a warning                                                                      | Supplied an exact metrics table with thresholds, rule names and severities                                 | Agent implemented the table. The developer's numbers replaced the agent's                                             |
| 4   | Built the table's checks with ESLint, jscpd and fallow side by side                                                                                             | Asked mid-task: "do we need ESLint if fallow can do the code metrics?"                                     | Agent compared both tools' capabilities, and ESLint stayed                                                            |
| 5   | Found `grill-me` depended on a missing `grilling` skill. Tried to install it, was blocked by a permission check, and started writing its own interview fallback | Interrupted: "I did not finish the installation of grill-me, check again"                                  | Agent dropped the fallback. The developer installed `grilling`, and `create-spec` delegates to it                     |
| 6   | Asked spec questions in batches, then took the unanswered ones "as accepted unless you object"                                                                  | "no I'm reviewing them" … "ask again one at a time"                                                        | The interview went one question at a time, 20 in all                                                                  |
| 7   | Designed its own `JsonLogger` interface and `RecordingLogger` fake for the spec's logging                                                                       | "remove JsonLogger, install pino & pino-http"                                                              | pino is used directly. The exception to CLAUDE.md's "wrap third-party libraries" rule is recorded as spec decision 17 |
| 8   | Recommended keeping the circuit breaker but tagging its scenarios as phase 2                                                                                    | "yes, let's remove the circuit breaker"                                                                    | The breaker left the spec. It's listed as deferred, for the README to cover                                           |
| 9   | Wrote the design document to `docs/design/`                                                                                                                     | "move the design document into the spec folder so the spec and design stays together"                      | Designs sit next to their spec as `NNN-<slug>.design.md`, and CLAUDE.md says so                                       |
| 10  | Started building the `implement-spec` skill by surveying the existing tooling                                                                                   | Interrupted: "fallow should work for mutation sweep"                                                       | The mutation gate uses fallow (`check:mutation`, plus `fallow-type-aware`)                                            |
| 11  | Its own recommendation had kept AC-25, tagged `@integration`, as a direct call to the config parser                                                             | "where is the integration test", then chose option 2                                                       | `createApp` validates the raw config, so AC-25 runs through the app. Test levels are now defined once, in CLAUDE.md   |
| 12  | Folded "counters are keyed by org" into its question about what the client key is                                                                               | "where dis the 'per org, not per client' come from?" … "there's nothing in the requirements about per-ort" | Limits count per client key (spec decision 19). The agent saved a rule to ask one decision per question               |
| 13  | Replaced the store's `async increment` with `Promise.resolve` to avoid a lint suppression                                                                       | "increment should be async"                                                                                | `async` restored, with a suppression that names its rule and reason                                                   |

## Session log

### 1. Framing: "a sample application to demonstrate rate-limiting middleware … for a job interview"

- **Agent:** found an empty repository. It asked four multiple-choice questions at once:
  - language and framework
  - rate-limiting algorithm
  - state storage (in-memory or Redis)
  - whether there was a written challenge prompt
- 🧭 **Developer:** rejected the question dialog and narrowed the task: "Let's just start with setting up the project using TypeScript and Express."
- **Why it matters:** the developer chose not to make design decisions before there was a working skeleton. Those decisions were later deferred to a structured spec interview (step 7).

### 2. Project scaffold

- **Agent:**
  - Set up Express 5, TypeScript 7 (ESM), Vitest, supertest and tsx.
  - Split the code into `createApp()` (testable, with no port) and `server.ts` (the only file that listens).
  - Ran a typecheck, the tests and a build, then started the built server and called `/health`.
- **Agent issue, fixed by the agent:** a temp-directory path didn't exist, so the verification server kept running. The agent found it by port and stopped it.

### 3. CLAUDE.md from a published guideline

- **Developer:** "Build a CLAUDE.md file. Start with akitaonrails.com '…clean-code-for-ai-agents/#the-short-version', focused on TypeScript."
- **Agent:**
  - Fetched the article. Its fetch tool could only return the article paraphrased, not verbatim, and the agent said so.
  - Adapted the article's rules into a TypeScript-specific CLAUDE.md: function and file size, greppable names, dependency injection, no `any`, comments that explain why, F.I.R.S.T. tests, and rate-limiting conventions.
  - Flagged that the article's Prettier advice pointed at a tool not yet installed.

### 4. Quality gates

- **Developer:** "Add quality gates: Prettier, testing with 95% code coverage, TypeScript compilation and linting."
- **Agent:**
  - Added Prettier, ESLint with typescript-eslint `strictTypeChecked`, and Vitest V8 coverage with 95% thresholds.
  - Combined them into one `npm run check` gate.
  - Showed the coverage gate actually fails: it injected an untested function, watched coverage drop to 70%, then reverted it.
- **Agent decision without asking:** typescript-eslint only supports TypeScript below 6.1, so the agent **downgraded TypeScript to 6.0.3** and reported it after the fact. (Redirected in step 5.)
- **Environment surprise, handled by the agent:**
  - A shell hook (RTK) rewrote an `npx` call into `pnpm`, which created pnpm lockfiles and reinstalled `node_modules`.
  - The agent inspected the files, removed them, reinstalled with npm, and added "use npm, never pnpm" to CLAUDE.md.

### 5. 🧭 Reverting the TypeScript downgrade

- **Developer:** "We can move back to TypeScript 7. I want to use ESLint for code quality metrics."
- **Agent:**
  - First tried npm `overrides`, which failed because npm doesn't apply overrides to peer dependencies.
  - Found Microsoft's `@typescript/typescript6` compatibility package. `typescript` is now aliased to it, for typescript-eslint, and `typescript-7` provides the compiler.
  - The two packages' `tsc` commands collided, so the scripts call TS 7 by path.
  - Showed TS 7 catching a type error and type-aware ESLint catching a floating promise.
  - Also added complexity and parameter limits of its own choosing.
- 🔍 **Developer:** "Where did the `@typescript/old` come from?"
- **Agent:** traced it to a dependency of the compatibility package: plain TypeScript 6 installed under another name, which also explained the `tsc` collision.

### 6. 🧭 Code metrics from an exact specification

- **Developer:** pasted a metrics table:
  - cyclomatic complexity 10, cognitive complexity 15
  - functions 40 lines, files 250 lines
  - nesting depth 3, 3 parameters
  - suppression rules
  - duplication limits, and a warning on mocking our own code
  - 95% coverage of new code, and CRAP score 30
  - mutation testing, dependency cycles and dead code, still pending
- **Agent:**
  - Implemented each row and confirmed every rule fires on deliberately bad probe files:
    - ESLint blocks named after the table (`foundations`, `foundations: suppressions`, `L4`)
    - `eslint-plugin-sonarjs` for cognitive complexity
    - `eslint-comments` for suppressions
    - jscpd for duplication
    - fallow for the CRAP score
  - Adapted the table to this repo and listed each change:
    - npm instead of pnpm
    - removed references to another project
    - added a minimal architecture import rule so that "can't be suppressed" protects something
  - No existing tool covered "coverage of changed lines", so it wrote a small, unit-tested script and tested it end to end in a throwaway git repo.
  - Synced CLAUDE.md to the new thresholds.
- 🔍🧭 **Developer, mid-task:** "Do we need ESLint if fallow can do the code metrics?"
- **Agent:** answered with a capability comparison.
  - Fallow covers complexity, length, CRAP, duplication, cycles and dead code.
  - ESLint is still required for nesting depth, parameter count, suppression rules, mock bans, type-aware correctness checks and editor feedback.
  - It flagged the one cost: the complexity limits are duplicated in two config files.

### 7. The `create-spec` skill

- **Developer:** "Create a skill create-spec … use the grill-me skill to ask questions until the specification is complete … given-then-when acceptance criteria that can be converted into integration or e2e tests."
- **Agent:**
  - Found that `grill-me` is a one-line wrapper around a `grilling` skill that wasn't installed, and that `grill-me` can only be started by the user, not by another skill.
  - Read the upstream source and documentation.
  - Tried to install `grilling` with the skills CLI. A permission check blocked it, so the agent started writing an interview fallback into the skill.
- 🧭 **Developer:** interrupted: "I did not finish the installation of grill-me, check again."
- **Agent:**
  - Re-checked and reported precisely what was still missing, with the one-line command for the developer to run.
  - Wrote `create-spec` to delegate to `grilling` instead of copying it.
  - The skill:
    - collects facts before asking questions
    - starts the interview from a set of topic branches (outcome, behavior, interface, errors, rate-limit edge cases, logging, scope, test level)
    - writes `specs/NNN-<slug>.md` from a template
    - tags each Gherkin scenario `@AC-n` and `@integration` or `@e2e`, and turns each into exactly one test
  - Interpreted "given-then-when" as standard Given / When / Then order, and said so.
- 🔍 **Developer:** installed `grilling`, then asked the agent to verify. The agent confirmed it came from the same pinned commit and had the same content it had already read.

### 8. Log tooling, a metrics smoke test and the first commits

- **Developer:** "would a hook be the best way to append to the log, or as a skill I execute every once in a while"
- **Agent:** recommended both. A `UserPromptSubmit` hook records each prompt verbatim to `docs/agent-prompts.jsonl`, and a `log-session` skill curates that record into this log, because a hook has no judgment. It built the hook, a `jq` timeline filter and the skill.
- **Developer:** "let's verify the code quality metrics. this doesn't need to be preserved, just a smoke test"
- **Agent:** ran every metric in a throwaway git copy of the repo: code just over each threshold failed with the right rule, and code at the threshold passed. It then deleted the copy and confirmed the working tree was untouched.
- **Developer:** "commit this in logical steps". **Agent:** six commits on a new `initial-setup` branch.
- **Developer:** asked why notifications weren't showing. **Agent:** traced the failures to a `terminal-notifier` `Stop` hook in the global settings, which had failed on every turn, and explained that it duplicated the terminal's built-in notifications.

### 9. 🧭 Spec 001: the interview

- **Developer:** ran `/create-spec` with the challenge brief pasted in: a 30-minute proof of concept with per-client limits and per-org thresholds (100/min standard, 500 premium), stricter limits on writes, a 429 naming the limit with `Retry-After`, configurable limits, and in-memory storage only.
- **Agent:** gathered repo facts, then asked a first round of numbered questions at once.
- **Developer:** answered only one: "2. let's assume it's multi-tenated and that a {client-key} will be in GET request urls, or post data".
- **Agent:** took the other answers "as accepted unless you object" and moved on to round 2.
- 🧭 **Developer:** "no I'm reviewing them", then "ask again one at a time".
- **Agent:** re-asked one question at a time, 20 in all, each with a recommendation. Developer answers that shaped the design:
  - "it's an identifier, we will need a separate middleware function that retrieves client config that can be used to get client limits". This created the resolver middleware.
  - "yes, use a path segment", then "a, let's keep api routes consistent", so the key is always in the URL path.
  - "yes, fixed window"
  - store failure: "a, but with a circuit breaker in case it is persistent", then "yes, fall back to local memory store"
- **Agent decision without asking:** its question about the client key also said that counters would be keyed by **org**. The developer's "correct" accepted that along with the rest of the question. (Revisited in step 14.)

### 10. 🧭 Spec 001: logging and scope cuts

- 🧭 **Developer:** "remove JsonLogger, install pino & pino-http"
- **Agent:** installed both and rewrote the spec's logging around them. It flagged that using pino's `Logger` type directly breaks CLAUDE.md's rule to wrap third-party libraries, and recorded the exception as decision 17.
- **Agent:** raised scope against the 30-minute budget and recommended keeping the circuit breaker but tagging its scenarios as phase 2.
- 🧭 **Developer:** "yes, let's remove the circuit breaker"
- **Agent:** removed it, kept fail-open on store errors, and listed the breaker under Out of scope for the README. Then "make commits for the spec": two commits, with the spec still a draft.

### 11. 🧭 The design document

- **Developer:** "create a design document for the implmentation of the components for the 001 spec. It should include components needed, types defined using the typescript-advanced-types skill, and an interaction diagram."
- **Agent:** wrote it to `docs/design/` with a module layout, branded and discriminated-union types, a sequence diagram, test fakes, an AC-to-component table and a TDD build order.
- 🧭 **Developer:** "move the design document into the spec folder so the spec and design stays together"
- **Agent:** moved it to `specs/001-tenant-rate-limiting.design.md` and added the convention to CLAUDE.md.
- **Agent:** recommended answering the spec's last open question, R2, by keeping AC-25 as a direct call to the config parser. The developer accepted ("yes, mark it ready and commit"). (Revisited in step 13.)

### 12. 🧭 The `implement-spec` skill

- **Developer:** asked for a skill that implements a spec from its design by TDD, with:
  - behavioral and property-based tests, all failing "for the right reason" before any implementation
  - the code-simplifier run "as a separate agent with a separate context" during refactor
  - gates: an integration test per acceptance criterion, a mutation sweep with no survivors, and a sub-agent code review that stops after three runs if major issues remain
  - `npm run check` at the end
- **Agent:** started by surveying the existing skills and plugins.
- 🧭 **Developer:** interrupted: "fallow should work for mutation sweep"
- **Agent:** worked out fallow's mutation flags by running them, installed its `fallow-type-aware` companion for `--typecheck`, and added a `check:mutation` script. The developer installed the code-simplifier plugin.

### 13. 🔍🧭 Trial run on one slice, and test levels defined once

- **Developer:** "let's see how the implement-spec works, run it on just one slice of the 001 spec"
- **Agent:** built config parsing (build step 1).
  - Its red check caught four tests failing for the wrong reason: their expected message called another function's stub. It replaced that with an independent test oracle.
  - It reported fixes the trial showed the skill needed.
- **Developer:** "update the skill with those fixes, then commit. for 4, follow claude.md". Fix 4 was about how a Scenario Outline maps to tests; CLAUDE.md says one test per scenario.
- 🔍 **Developer:** "where is the integration test"
- **Agent:** "There isn't one." AC-25 was tagged `@integration` but called the parser directly, as its own R2 recommendation had allowed. It offered options.
- 🧭 **Developer:** "2": `createApp` takes the raw config and validates it, so AC-25 runs through the app.
- 🔍 **Developer, mid-task:** "was this missing in the skill?"
- **Agent:** added rules to `implement-spec` and `create-spec`. Its review runs then kept finding other places in the skills that described test levels differently. At the third run it stopped, as the skill requires, and proposed defining test levels once in CLAUDE.md. The developer agreed ("yes").
  - The reviews also found a real bug: an already-parsed config passed to `createApp` failed with a misleading message. It was fixed test-first.
- 🔍 **Developer:** "wouldn't it be easier to use a node import statement to read the config file"
- **Agent:** argued against it: a static JSON import loses the `RATE_LIMIT_CONFIG` override. The developer didn't pursue it.
- **Developer:** "convert the prompt used for the design document into a skill". **Agent:** wrote `create-design`, then made three commits.

### 14. 🔍🧭 Slice 2, and per-org counting removed

- **Developer:** "run implement-spec on the next slice of spec 001"
- **Agent:** built request classification and the fixed-window store. All gates passed.
- 🔍 **Developer:** "where dis the 'per org, not per client' come from?"
- **Agent:** "The idea came from me". It had bundled per-org counting into a bigger question during the interview, and the brief doesn't settle it.
- 🧭 **Developer:** "I was answering in the affirmative it would be an identifier, there's nothing in the requirements about per-ort"
- **Agent:** switched to counting per client key through the spec, design, config, code and tests (decision 19). It saved a memory to ask each design decision as its own question.
- 🔍 **Developer:** "Is the WriteMethod something we're going to need in future slices?" **Agent:** no. Developer: "yes, remove it".
- **Agent decision without asking:** in the store, it had replaced `async increment` with `Promise.resolve` to avoid a lint suppression.
- 🧭 **Developer:** "increment should be async". **Agent:** restored `async`, with a suppression that names its rule and reason, so store errors reach the fail-open path as rejections. Then two commits.

### 15. Slices 3 to 5

- **Developer:** "run implement-spec on the next slice", then "commit slice 3", "how many slices are left", "okay let's start slice 4", "start slice 5".
- **Agent, slice 4 (logging):**
  - **Agent decision without asking:** to match the spec's wording, it renamed pino-http's `request aborted` line to `request completed`.
  - Review run 2 flagged that this hides aborted requests. The agent stopped and asked, since the spec didn't decide it. The developer chose "option A": keep `request aborted` and amend the spec.
  - Review run 3, the last allowed, found that a 5xx log line doesn't carry the route's real error. The agent stopped rather than run a fourth review. The developer chose "c": record the gap in the spec's Out of scope for the README.
- **Agent, slice 5 (client resolution):** clean on the first review. Committed.
- A usage limit ended the session as slice 6 started.

### 16. Slice 6: the middleware, the router and the acceptance tests

- **Developer:** "let's start slice 6", in a new session.
- **Agent:**
  - Wrote all 24 remaining acceptance tests red first, against stubs.
    - The router tests first failed on the limiter's stub, which is the wrong reason. The agent rewrote them against a bare app.
    - One of its own expectations was wrong (`/api/hello` is now an unknown client key, so 403, not 404). It explained the fix before making it.
  - Caught a false 100% mutation score: 35 mutants had never really been tested, because creating a server per supertest request ran the machine out of local ports (`EADDRNOTAVAIL`). It made the test helper reuse one server and connection, then reran the sweep.
  - The code reviews found two real bugs in fail-open, both from describing an unusual store error: `JSON.stringify` throws on a BigInt or a cycle, and `util.inspect` can throw too. Each was fixed test-first.
  - A reviewer agent left a probe test file that broke lint for a while. It was gone before the final check.
- **Developer:** "those nits are fine", then "I think those are fine too, just add them to the readme in things left out of the POC" about the two pre-existing findings.
- **Agent:** there was no README yet (step 7), so it added both to the spec's Out of scope and to the README's list of known failure modes, which step 7 builds from. Then "commit step 6".

### 17. Step 7 and a pnpm install the agent didn't run

- **Developer:** "complete step 7"
- **Agent:** `server.ts` already matched the design. It smoke-tested the real process (headers, 403, JSON logs, exit code 1 on a bad config) and the compiled build, then wrote the README.
- **Environment surprise:** `npm run check` failed because pnpm had installed into the folder during the step: `pnpm-lock.yaml`, `pnpm-workspace.yaml` and a pnpm-style `node_modules`. The agent hadn't run pnpm. It stopped and asked before deleting files it didn't create or reinstalling.

### 18. A script to try the rate limiter

- **Developer:** "lets create a script that can be used to test the rate limiting". The pnpm question from step 17 was left unanswered, and the agent left it alone.
- **Agent:**
  - Built `npm run demo:rate-limit`. It sends a burst, sequential or parallel, to a running server and prints each response's status and rate-limit headers, then a summary.
  - Ran it against the real server.
  - Its own mutation sweep found 10 survivors and 11 untested mutants. To close them it:
    - injected the request sender, so a `ControlledSender` fake can show sequential versus parallel without timers
    - added a `RecordingServer` fake to pin each method's path and body
    - moved the entry's logic into a testable `runDemo`
  - The sweep ended with no survivors. Nothing is committed, and the pnpm state is unresolved.

## Patterns in how the agent was steered

- **Scope first, design later.** The developer declined early design questions and moved design decisions into a structured, repeatable spec interview.
- **Holding the line on tool choices.** When the agent traded TypeScript 7 for convenience, the developer reversed it and stated the goal (ESLint for metrics). The agent then found a way to keep both.
- **Exact requirements beat agent defaults.** The pasted metrics table replaced thresholds the agent had picked on its own.
- **Checking understanding.** The "where did `@typescript/old` come from" and "do we need ESLint" questions tested whether the agent understood its own changes before accepting them.
- **Correcting the agent's premise.** When the agent worked around a missing dependency, the developer stopped it and fixed the environment instead, so the agent used the real `grilling` skill rather than a copy.
- **One decision per question.** Batched questions let an unrequested design choice through: per-org counting rode along with "it's an identifier". The developer slowed the interview to one question at a time, and later traced the choice back to its source.
- **Encoding the process.** One-off prompts became skills (`create-spec`, `create-design`, `implement-spec`, `log-session`), and trial runs fed fixes back into them. A fixed stopping rule (three review runs) made the agent stop and hand undecided behavior back to the developer instead of choosing for itself.
- **Verification as a habit.** The developer kept asking for proof. In response, the agent showed each quality gate failing on deliberately bad input before reporting it done.

<!-- log-session checkpoint: 2026-12-16T18:27:18.461Z -->
