# NNN: <Feature name>

- **Status:** Draft | Ready
- **Created:** YYYY-MM-DD

## Outcome

<Who benefits and what they can do afterwards that they can't today. Two or three sentences.>

## Behavior

<The main flow, step by step, with concrete numbers.>

## Interface

### HTTP

| Method | Path | Status codes | Headers set |
| --- | --- | --- | --- |
| | | | |

<Request and response bodies as JSON examples.>

### Options

| Option | Type | Default | Validation (error message includes the bad value) |
| --- | --- | --- | --- |
| | | | |

## Errors and failure modes

- <Invalid configuration: …>
- <Invalid request: …>
- <Store or dependency failure: fail open or fail closed, and why.>

## Edge cases

- <Window boundary: …>
- <Concurrent requests: …>
- <Missing client key: …>
- <Clock skew: …>

## Observability

- <Structured log lines (JSON fields) and the headers each response exposes.>

## Out of scope

- <Explicitly excluded, or deferred to a later spec.>

## Decisions

| # | Decision | Reason |
| --- | --- | --- |
| 1 | | |

## Acceptance criteria

```gherkin
Feature: <Feature name>

  Background:
    Given <setup shared by every scenario>

  @AC-1 @integration
  Scenario: <Behavior, stated as an outcome>
    Given <starting state with concrete values>
    When <one client action>
    Then <observable outcome>
    And <further observable outcome>
```

## Open questions

- <Unresolved question, or "None" when Status is Ready.>
