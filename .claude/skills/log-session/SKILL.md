---
name: log-session
description: Append the latest agent interactions to docs/agent-interaction-log.md, curating where the developer redirected, corrected or checked the agent. Run at natural breakpoints, such as after a feature or before a commit.
disable-model-invocation: true
---

# Log session

`docs/agent-interaction-log.md` shows interviewers how the developer works with coding agents. Your job is to extend it with everything that happened since its last checkpoint. Curate it; don't transcribe it.

## Sources

- **Checkpoint:** the last `<!-- log-session checkpoint: <ISO timestamp> -->` comment at the end of the log. Everything after that time is new.
- **Raw prompts:** `docs/agent-prompts.jsonl`, one JSON object per line.
  - The `UserPromptSubmit` hook appends each prompt with its `ts`, `session_id` and `transcript_path`.
  - This file is the record of what the developer typed, word for word.
- **Transcripts:** the `transcript_path` values in the raw prompts newer than the checkpoint.
  - Also check any `*.jsonl` in `~/.claude/projects/<cwd with "/" replaced by "-">/` modified since the checkpoint.
  - Condense each one with the filter next to this skill:

    ```sh
    jq -c --arg since "<checkpoint>" -f .claude/skills/log-session/timeline.jq "<transcript>"
    ```

  - The output lists events of these kinds:
    - `prompt` and `mid-turn-message`: the developer's messages. Mid-turn messages can be missing from the raw prompts.
    - `interrupt`, `tool-rejected` and `tool-denied`: the developer stopping or refusing the agent, or a permission check blocking it.
    - `tool-error`: a failed tool call.
    - `agent-text` and `agent-tool`: what the agent said and did.

If there are no events after the checkpoint, say so and stop.

## Steps

1. **Read the whole log first**, so you know the existing numbering, tone and patterns.
2. **Build the timeline** from the sources above, in time order.
3. **Group events into steps.** A step is one developer request and the agent's work on it. Fold routine follow-ups into the step they belong to, e.g. "yes" or "okay, now".
4. **Classify each developer turn.**
   - 🧭 **Redirect**: the developer changed what the agent was doing. This includes:
     - rejecting a tool call or interrupting
     - reversing a decision the agent made on its own
     - narrowing or widening scope
     - replacing the agent's defaults with exact requirements
     - correcting a wrong premise
   - 🔍 **Check**: the developer tested the agent's understanding or work. Examples: "where did X come from", "do we need Y", "check again".
   - **Plain request**: neither.
   - Also note decisions the agent made **without asking**. They give the redirects that follow their context.
5. **Append to the log:**
   - Add a row to "Summary of redirects" for each new redirect, continuing the numbering: what the agent did, how the developer redirected it, and the outcome.
   - Add one `### N. <title>` section per step under "Session log", continuing the numbering.
     - Use the existing shape: **Developer** (quote briefly and verbatim), **Agent**, and 🧭 or 🔍 lines where they apply.
   - Update "Patterns in how the agent was steered" only when a step shows a pattern the list doesn't already cover.
   - Replace the checkpoint comment with the timestamp of the last event you logged. Keep it the final line of the file.
6. **Format** the log with `npx prettier --write docs/agent-interaction-log.md`.
7. **Report** to the developer:
   - the new steps and redirects, one line each
   - any event you left out or weren't sure how to classify, so they can correct it

## Rules

- **Only log what the transcript shows.** Never invent a motive. Describe the reasoning only when the developer or the agent stated it.
- **Record the agent's missteps plainly**, such as overreach, wrong assumptions and side effects. They are what make the redirects legible.
- **Quote the developer briefly and verbatim**, including typos only when the meaning depends on them.
  - For long pastes, summarize the paste and quote only the request around it.
- **Keep private details out:**
  - no names, emails, tokens or secrets
  - no absolute home-directory paths
  - nothing the developer marked sensitive
- **Never edit or delete existing entries**, except the checkpoint and a pattern that a new step refines.
- **Never edit `docs/agent-prompts.jsonl`.** It is the raw record.
