#!/usr/bin/env bash
set -euo pipefail

: "${TASK:?TASK is required}"

if [[ ! "$TASK" =~ ^[a-z0-9-]+$ ]]; then
  echo "invalid task name: $TASK" >&2
  exit 2
fi

TASK_FILE="/app/tasks/${TASK}.md"

if [[ ! -f "$TASK_FILE" ]]; then
  echo "task not found: $TASK" >&2
  exit 2
fi

PROMPT="$(cat "$TASK_FILE")"

if [[ -n "${INPUT:-}" ]]; then
  PROMPT+=$'\n\n## 依頼内容\n\n'"$INPUT"
fi

set +e
RESULT="$(claude -p "$PROMPT" \
  --output-format json \
  --max-turns "${MAX_TURNS:-20}" \
  --max-budget-usd "${MAX_BUDGET_USD:-1}" \
  --permission-mode "${PERMISSION_MODE:-dontAsk}")"
STATUS=$?
set -e

echo "$RESULT"

if [[ $STATUS -ne 0 ]]; then
  exit "$STATUS"
fi

if [[ "$(jq -r '.is_error' <<<"$RESULT")" != "false" ]]; then
  exit 1
fi
