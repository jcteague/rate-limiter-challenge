---
name: create-design
description: Write the implementation design for a spec in specs/: the components needed, their types (designed with the typescript-advanced-types skill), an interaction diagram, test support, an acceptance-criteria-to-components table and a TDD build order, detailed enough that implement-spec can build it without further design decisions. Saves it next to the spec as specs/NNN-<slug>.design.md. Use when the user wants to design, plan the components of, or write a design document for a spec, or types /create-design.
argument-hint: "<spec number or path, e.g. 001>"
---

# Create design

Turn `specs/NNN-<slug>.md` (the contract) into `specs/NNN-<slug>.design.md` (the plan). The design must be detailed enough that the next phase, `implement-spec`, can build the feature test-first **without making further design decisions**.

**Never implement the feature in this skill.** The output is the design document only. The spec is the contract: if the design needs something the spec doesn't say, or would contradict it, stop and ask the user rather than deciding it in the design.

## 1. Preconditions

Stop and tell the user if any of these fails.

1. **Spec:** `$ARGUMENTS` names a spec in `specs/`. If it's empty, ask which spec, and nothing else.
2. **Status:** the spec is `Ready`, or `Draft` with `Open questions` "None". If questions are open, list them and stop: a design can't settle them.
3. **No design yet:** if `specs/NNN-<slug>.design.md` already exists, ask whether to revise it or start over.

## 2. Gather facts

Facts are yours to find, never the user's. Read in full:

- the spec: every decision, option, error message and `@AC-n` scenario
- `CLAUDE.md`: structure, code metrics, code style, TypeScript rules, the "Test levels" section, HTTP and logging conventions
- `src/` and `test/`: what exists today, what the design changes, and the test style and fakes already in use
- `package.json`: the dependencies the design may use. Add none without asking the user.

If a dependency's API matters to the design (an Express overload, a logger's options), check it in `node_modules` or its docs. Don't guess.

## 3. Design the types

Invoke the `typescript-advanced-types` skill with the Skill tool before writing any types, and apply it within `CLAUDE.md`'s TypeScript rules:

- `readonly` everywhere; config objects deeply readonly
- variants as discriminated unions with a `kind` (or similar) tag, never optional-field soup
- branded types for domain identifiers, constructed only at the one proven boundary (usually a parser), the only place `as` is allowed
- `ReadonlyMap` for lookups keyed by external input, never plain objects
- template literal types and `as const` tuples where a fixed set of names or header strings drives the code
- no `any`, no `!`, explicit parameter and return types on exports

Write every type and exported signature as real TypeScript, with a one-line TSDoc for intent where it isn't obvious. Bodies are left out; signatures are not.

## 4. Write the design

Create `specs/NNN-<slug>.design.md` with these sections, in this order:

```markdown
# Design NNN: <spec title>

- **Spec:** [`specs/NNN-<slug>.md`](./NNN-<slug>.md). The spec is the contract. If this document disagrees with it, the spec wins.
- **Created:** <YYYY-MM-DD>
- **Purpose:** enough detail to implement spec NNN test-first without making further design decisions.

## 1. Overview
## 2. Module layout
## 3. Types
## 4. Interactions
## 5. Test support
## 6. Acceptance criteria → components
## 7. Build order (TDD)
## 8. Known risks to check early
```

What each section holds:

1. **Overview:** a Mermaid `flowchart` of the components, from the entry point (`server.ts`) through `createApp` and the middleware chain to the handlers, plus a few sentences on the main design choices.
2. **Module layout:** a table of every file the design adds or changes (mark changed ones): `File | Responsibility | Exports | ~Lines`.
   - One responsibility per module, grouped by feature (`src/rate-limit/`), never by kind (`utils/`).
   - Middleware is a factory that takes options and returns a `RequestHandler`.
   - Third-party libraries sit behind a small interface the project owns.
   - Every estimate fits `CLAUDE.md`'s 200-line aim; split a file that doesn't.
3. **Types:** the conventions you applied (section 3 above), then one subsection per module (`### 3.n <name> (path)`) with its types and exported signatures in `ts` blocks. Name the spec decision or AC each non-obvious choice serves.
4. **Interactions:** a Mermaid `sequenceDiagram` with `autonumber` of one request through every component, with `alt` blocks for each branch the spec defines (rejections, errors, fail-open paths). Add a second diagram only for a flow the first can't show, such as startup.
5. **Test support:** the named fakes and test helpers (`FakeClock`, a log capture, a failing store and so on), as signatures in `ts` blocks with their file paths. Time is injected as `now: () => number`. Say how tests build the app at each level in `CLAUDE.md`'s "Test levels", and never seed internals.
6. **Acceptance criteria → components:** a table `AC | Main components | Test file` covering **every** `@AC-n`, with the test file at the AC's tagged level. Then list the unit tests that go beyond the ACs, one per new function or branch the ACs don't reach (`CLAUDE.md` requires a test for every new function).
7. **Build order (TDD):** numbered steps, each small enough for one red → green → refactor cycle and naming the files and ACs it covers. Order them so each step depends only on earlier ones: leaf types and pure functions first, then fakes, then middleware, then wiring and the AC suites, then `server.ts` and docs. `implement-spec` uses these steps as its cycles.
8. **Known risks to check early:** a table `Risk | Check | Fallback` for each assumption that could break the design (a library behavior, a type inference, a slow test), with the build step or AC that will expose it.

## 5. Check the design

Before showing it to the user, check:

- Every spec decision, option, error message and `@AC-n` appears somewhere in the design, and nothing contradicts the spec.
- Every AC is in section 6 and in a build step in section 7.
- Every export in section 2 has its types or signature in section 3, and every component in the diagrams is in section 2.
- No type uses `any`, `!`, or `as` outside the proven boundary; nothing needs a lint rule disabled or a threshold lowered.
- Every test file path mirrors its `src/` path, as `CLAUDE.md` requires.
- An implementer would have no design decision left to make. If one remains, decide it with the user, not silently.

Run `npm run format` so Prettier formats the new file.

## 6. Review with the user

Summarize the design: the modules, the key type decisions, the build order and the risks. Ask about any choice the spec left open that you had to propose. Revise until the user confirms it.

Don't commit unless the user asks. When they do, commit the design on its own.

## Done when

- `specs/NNN-<slug>.design.md` exists with all eight sections.
- Every check in section 5 passes.
- The user has confirmed it.
