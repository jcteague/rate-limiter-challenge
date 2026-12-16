---
name: implement-spec
description: Implement a Ready spec from specs/ test-first, following its design document. Runs red-green-refactor cycles with behavioral and property-based tests, then a separate-context code-simplifier refactor, then gates on acceptance-criteria tests, a fallow mutation sweep with no survivors, sub-agent code review, and npm run check. Use when the user wants to implement, build or start work on a spec, or types /implement-spec.
argument-hint: "<spec number or path, e.g. 001>"
---

# Implement spec

Turn `specs/NNN-<slug>.md` (the contract) and `specs/NNN-<slug>.design.md` (the plan) into working, tested code. If the spec and the design disagree, the spec wins.

**The work is done only when every gate in section 5 passes.** Never say it is complete, finished or working before then.

## 1. Preconditions

Stop and tell the user if any of these fails. Don't work around it.

1. **Spec:** `$ARGUMENTS` names a spec in `specs/` with `Status: Ready`. Implement nothing else.
2. **Design:** `specs/NNN-<slug>.design.md` exists. If it's missing, stop and suggest running `create-design` first.
3. **Simplifier agent:** the `code-simplifier:code-simplifier` agent type is available. If it isn't, ask the user to run `/plugin install code-simplifier@claude-plugins-official`, then wait.
4. **Property testing:** `fast-check` is in `devDependencies`. If it isn't, install it with `npm install -D fast-check`. Configure it once, in a Vitest setup file, with `fc.configureGlobal({ seed: 20260101, numRuns: 100 })`, so runs are repeatable (F.I.R.S.T.).
5. **Branch:** if you're on `main`, create `spec/NNN-<slug>` first.
6. **Base ref:** record the base ref for gates as `BASE`. Use `main`, or the branch point if the user names one.

Read these in full before writing anything:

- the spec
- the design
- `CLAUDE.md`, for the code metrics, style and test rules every cycle must keep
- the existing `src/` and `test/` files the design touches

## 2. Plan the cycles

Use the design's **build order** as the cycle list. Each cycle has:

- the components it builds (from the design's module layout)
- the acceptance criteria it covers (from the design's AC → components table)
- the unit and property tests it needs

Make a todo item per cycle. Then run section 3 once for each cycle, in order.

## 3. One TDD cycle

### 3.1 Red: write tests that fail for the right reason

Write every test for the cycle before any production code.

**Behavioral tests**

- **Acceptance criteria:** one test per `@AC-n` scenario.
  - Name it exactly `"AC-n: <scenario title>"`.
  - A `Scenario Outline` is still **one** test with exactly that name (CLAUDE.md). Don't use `it.each`, and don't add a row suffix to the name. Instead, loop over the `Examples` rows inside the test, and label each assertion with its row (`expect(actual, "<row>")`) so a failure names the row.
  - Write it at the scenario's tagged level, exactly as `CLAUDE.md` "Test levels" defines it: how it runs, the action it takes, and what it may assert.
    - `@integration`: in-process `createApp()` with the design's named fakes (`FakeClock`, `LogCapture` and so on).
    - `@e2e`: the real `server.ts` process.
  - Set up state only the way that level allows, never by seeding internals.
- **Unit tests:** cover every new exported function, using example-based checks of its documented behavior and edge cases.

**Property-based tests** (fast-check) go wherever a rule holds for a whole input space, not just a few examples. Typical fits:

- **Invariants:** counts increase monotonically, a reset time is always in the future, a clamped value stays in range.
- **Algebraic laws:** order independence, idempotence, round trips (parse ∘ format).
- **Validators:** valid input always parses, and invalid input always throws with the bad value in the message.
- **Pure decision functions:** tie-breaks, picking the minimum or maximum.

Don't write property tests for wiring, HTTP routes or fixed scenarios. Those are behavioral tests. Name each property test for the rule it proves, e.g. `"secondsUntil is at least 1 for any resetAt and now"`.

**Stubs.** To make the tests compile, add production stubs with the design's exact signatures and types. Each stub body throws `new Error("not implemented: <function name>")`. Typecheck must pass (`npm run typecheck`). A test that can't compile isn't red; it's broken.

**Verify the failure reason.** Run the cycle's tests and check **every** failing test. Each one must fail for the right reason:

| Right reason | Wrong reason: fix the test or the setup, then rerun |
| --- | --- |
| An assertion on the specified behavior fails (expected vs received) | Import, syntax, type or module-resolution errors |
| The unit under test throws its `not implemented: <name>` error | Errors from test setup, fakes or helpers |
| | A timeout, or a different function's stub throwing |
| | A test that **passes** before the implementation exists |

A test that already passes is either redundant or tests the wrong thing. Fix it, or delete it if it adds nothing.

Report the red results to the user in a compact table (test → failure reason) before moving on.

### 3.2 Green: make the tests pass

- Write the simplest code that makes the cycle's tests pass, following the design.
- Don't add behavior that no test asks for.
- Never change a test's assertions just to make it pass. If a test is wrong, say why, fix it, and confirm it fails for the right reason first.
- Run the **whole** suite (`npm test`). Every test must pass, including earlier cycles' tests.
- Run `npm run format`, so the refactor and review see formatted code.

### 3.3 Refactor: a separate-context simplifier

1. Spawn the `code-simplifier:code-simplifier` agent with the Agent tool. It runs in its own context. Give it:
   - the cycle's production and test files, by path
   - the `CLAUDE.md` rules: metrics, naming, comments, TypeScript and test rules
   - constraints:
     - preserve behavior and every public signature and type from the design
     - don't weaken, delete or rewrite test assertions
     - don't disable lint rules or lower thresholds
     - report every change it made, file by file
2. Read its report and review its diff yourself.
3. Run `npm run typecheck`, `npm run lint` and `npm test`.

**The refactor phase isn't complete until every test passes.**

- If something fails, fix the simplifier's change, or revert that change if it can't be fixed without altering behavior.
- Never fix a failure by changing a test's expectations.
- Rerun until everything is green.
- Run `npm run format` once more before moving on.

## 4. After all cycles

Run `npm test` once more and confirm the whole suite passes. Then start the gates.

## 5. Quality gates

Run them in this order. If a gate makes you change production code, the change goes through a TDD cycle (section 3). Then rerun every earlier gate whose result the change could affect.

### Gate 1: every acceptance criterion has a test at its level

1. List every `@AC-n` in the spec, with its title and tag (`@integration` or `@e2e`).
2. For each one, find exactly one test named `"AC-n: <title>"` (`grep -rn '"AC-n: ' test/`). Its title must match the scenario title.
3. Confirm it's at its tagged level, as `CLAUDE.md` "Test levels" defines it.
   - An `@integration` test builds the app with `createApp()` and never starts `server.ts`.
   - An `@e2e` test starts the `server.ts` process.
   - Either way, it asserts only what that level may assert.
4. Confirm it ran and passed in the last `npm test`.

Show the table (AC → test file:line → pass). Any AC with no test, a mismatched name or the wrong level fails the gate. Write the missing test red-first through section 3.

If an AC can't be tested at its tagged level, the gate fails. **Stop and ask the user**, even if a spec decision allows a substitute such as calling a function directly. Don't pass the gate by citing that decision. The user picks the fix: change the design so the AC is observable at its level, or change the AC's tag in the spec.

### Gate 2: mutation sweep with no survivors

Run fallow's mutation testing on the code this branch changed:

```bash
npm run check:mutation -- --base "$BASE"
```

That is `fallow mutation --function-scope --typecheck --survivor-causes --min-score 100 --min-coverage 100`, so both a survivor and an uncovered mutant fail it. Add `--allow-dirty` if the worktree has uncommitted changes.

- **Survived** or **no_coverage** mutants fail the gate. For each one, use `npx fallow mutation inspect` / `tasks` and the `cause` to see what the tests miss.
  - Write a test that kills it. The test must fail against the mutant and pass against the real code.
  - Prefer strengthening an assertion, or adding a property, over adding another example.
- After adding the killing tests, rerun the full command. Don't use `--recheck`: fallow refuses it while production changes are uncommitted. A full rerun is fast, because fallow caches the results of unchanged mutants.
- **Equivalent mutants**: a mutant counts as equivalent only if no input could ever tell it apart from the original. Record it in `specs/NNN-<slug>.mutation-verdicts.json` (fallow's verdict document, passed with `--verdicts`), with a reason for each one. Then list every equivalent mutant and its reason to the user in the final report. "Hard to test" isn't a reason.
- A `compile_error` from `--typecheck` leaves the score and needs nothing more.

The gate passes when the score is 100% and no mutant has `survived` or `no_coverage` status.

### Gate 3: sub-agent code review (at most 3 runs)

Spawn a `general-purpose` agent. Tell it to:

1. Invoke the `code-review` skill with the Skill tool at level `high`, against the changes on this branch since `BASE`.
   - Uncommitted new files don't show in `git diff`. List them by path in the prompt (`git ls-files --others --exclude-standard`), and tell the agent to review them in full. Leave out files that aren't part of the change.
   - Formatting isn't a review finding; Gate 4 handles it.
2. Return **every** finding as a JSON array of `{ severity, file, line, summary, failure_scenario }`:
   - `severity` is `important` (a bug the change adds or makes worse), `pre_existing` or `nit`
   - return the findings only; apply no fixes

Classify the findings:

- **Major:** `important`.
- **Minor:** `nit` and `pre_existing`. Collect these for the final report. Don't fix them unless the user asks.

If there are major findings:

1. Check each one against the code. Drop any that can't happen, and say why.
2. Fix each confirmed finding through a TDD cycle (section 3):
   - a regression test that fails for the right reason
   - the fix
   - the simplifier refactor
3. Rerun gates 1 and 2 for the changed files.
4. Run the review agent again.

Count the runs. **If major findings remain after the third run, stop.** Tell the user what remains, what you tried and the current state, and wait for them to decide. Don't run a fourth review on your own.

### Gate 4: format and check

1. `npm run format`.
2. `npm run check`. It must pass: format, typecheck, lint, duplication, tests with coverage, and CRAP.
3. `npm run check:coverage -- "$BASE"`. Changed lines and branches must be at least 95%.

If anything fails, fix the code, not the thresholds or rules (CLAUDE.md). A fix to production code goes through section 3, and then the earlier gates rerun as described at the start of section 5.

## 6. Report

Only after all four gates pass, tell the user:

- **What was built:** the modules, and the tests per kind (AC, unit, property).
- **Gate 1:** the AC traceability table.
- **Gate 2:** the mutation score, the mutant counts, and every equivalent mutant with its reason.
- **Gate 3:** how many review runs it took, the major findings fixed, and **every minor finding** (file:line and summary) for the user to decide on.
- **Gate 4:** the `npm run check` and changed-coverage results.
- **Departures:** anything that departed from the design, and why.

Don't commit unless the user asks.
