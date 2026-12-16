# Agent interaction log

This log records how this project was built with an AI coding agent (Claude Code).
It covers what was asked, what the agent did, and where the developer redirected it.
The entries are in session order.

**Legend:** 🧭 = the developer redirected the agent · 🔍 = the developer checked the agent's work or understanding

## Summary of redirects

| #   | Agent's move                                                                                                                                                    | Developer's redirect                                                                              | Outcome                                                                                           |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| 1   | Opened with four up-front design questions: stack, algorithm, storage and challenge prompt                                                                      | Rejected the questionnaire: "just start with setting up the project using TypeScript and Express" | Work became incremental: scaffold first, decide design later                                      |
| 2   | Downgraded TypeScript 7 → 6 on its own, because typescript-eslint doesn't support TS 7                                                                          | "Move back to TypeScript 7, I want to use ESLint for code quality metrics"                        | Kept both: TS 7 compiles, and a TS 6 compatibility package serves typescript-eslint               |
| 3   | Chose its own lint limits: complexity 8, 3 params, depth 2, 20-line functions as a warning                                                                      | Supplied an exact metrics table with thresholds, rule names and severities                        | Agent implemented the table. The developer's numbers replaced the agent's                         |
| 4   | Built the table's checks with ESLint, jscpd and fallow side by side                                                                                             | Asked mid-task: "do we need ESLint if fallow can do the code metrics?"                            | Agent compared both tools' capabilities, and ESLint stayed                                        |
| 5   | Found `grill-me` depended on a missing `grilling` skill. Tried to install it, was blocked by a permission check, and started writing its own interview fallback | Interrupted: "I did not finish the installation of grill-me, check again"                         | Agent dropped the fallback. The developer installed `grilling`, and `create-spec` delegates to it |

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

## Patterns in how the agent was steered

- **Scope first, design later.** The developer declined early design questions and moved design decisions into a structured, repeatable spec interview.
- **Holding the line on tool choices.** When the agent traded TypeScript 7 for convenience, the developer reversed it and stated the goal (ESLint for metrics). The agent then found a way to keep both.
- **Exact requirements beat agent defaults.** The pasted metrics table replaced thresholds the agent had picked on its own.
- **Checking understanding.** The "where did `@typescript/old` come from" and "do we need ESLint" questions tested whether the agent understood its own changes before accepting them.
- **Correcting the agent's premise.** When the agent worked around a missing dependency, the developer stopped it and fixed the environment instead, so the agent used the real `grilling` skill rather than a copy.
- **Verification as a habit.** The developer kept asking for proof. In response, the agent showed each quality gate failing on deliberately bad input before reporting it done.

<!-- log-session checkpoint: 2026-12-16T01:13:40.254Z -->
