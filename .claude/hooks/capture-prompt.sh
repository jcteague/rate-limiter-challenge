#!/bin/sh
# Appends each submitted prompt to docs/agent-prompts.jsonl, the raw record behind
# docs/agent-interaction-log.md (curated by the /log-session skill).
# Must print nothing: UserPromptSubmit stdout is injected into the model's context.
log="${CLAUDE_PROJECT_DIR:-.}/docs/agent-prompts.jsonl"
jq -c '{ts: (now | todate), source: "hook", session_id, transcript_path, prompt}' >> "$log"
