# Condenses a Claude Code session transcript (JSONL) into timeline events newer than $since.
# Usage: jq -c --arg since 2026-01-01T00:00:00Z -f timeline.jq <transcript.jsonl>
# Event kinds: prompt, mid-turn-message, interrupt, tool-rejected, tool-denied, tool-error,
# agent-text, agent-tool.
def clip($n): if length > $n then .[0:$n] + "…" else . end;
def error_kind:
  if test("doesn't want to proceed") then "tool-rejected"
  elif test("denied|no verdict") then "tool-denied"
  else "tool-error" end;

select((.timestamp // "") > $since)
| .timestamp as $ts
| if .type == "user" and (.message.content | type) == "string" and (.isMeta | not) then
    {ts: $ts, kind: "prompt", text: .message.content}
  elif .type == "user" and (.message.content | type) == "array" then
    .message.content[]
    | if .type == "text" and (.text | startswith("[Request interrupted")) then
        {ts: $ts, kind: "interrupt", text: .text}
      elif .type == "tool_result" and .is_error == true then
        (.content | tostring) as $c | {ts: $ts, kind: ($c | error_kind), text: ($c | clip(200))}
      else empty end
  elif .type == "queue-operation" and .operation == "enqueue"
       and ((.content // "") | startswith("<agent-message") | not) then
    {ts: $ts, kind: "mid-turn-message", text: .content}
  elif .type == "assistant" then
    .message.content[]?
    | if .type == "text" then
        {ts: $ts, kind: "agent-text", text: (.text | clip(400))}
      elif .type == "tool_use" then
        {ts: $ts, kind: "agent-tool",
         text: ("\(.name): " + ((.input.description // .input.file_path // .input.skill
                // .input.prompt // "") | tostring | clip(160)))}
      else empty end
  else empty end
