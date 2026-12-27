#!/usr/bin/env bash
set -euo pipefail

notify() {
  if [[ -z "${SLACK_BOT_TOKEN:-}" || -z "${SLACK_CHANNEL:-}" ]]; then
    return 0
  fi

  local text="${1:0:11000}"
  local base payload response

  base="$(jq -n \
    --arg channel "$SLACK_CHANNEL" \
    --arg text "$text" \
    --arg thread "${SLACK_THREAD_TS:-}" \
    '{channel: $channel, text: $text} + (if $thread != "" then {thread_ts: $thread} else {} end)')"

  for payload in \
    "$(jq --arg text "$text" '. + {blocks: [{type: "markdown", text: $text}]}' <<<"$base")" \
    "$base"; do
    response="$(curl -sS -X POST https://slack.com/api/chat.postMessage \
      -H "Authorization: Bearer ${SLACK_BOT_TOKEN}" \
      -H "Content-Type: application/json; charset=utf-8" \
      --data-binary "$payload" || true)"

    if [[ "$(jq -r '.ok' <<<"$response" 2>/dev/null)" == "true" ]]; then
      return 0
    fi

    echo "slack: $(jq -r '.error // "request failed"' <<<"$response" 2>/dev/null || echo "request failed")" >&2
  done
}

: "${TASK:?TASK is required}"

if [[ ! "$TASK" =~ ^[a-z0-9-]+$ ]]; then
  echo "invalid task name: $TASK" >&2
  exit 2
fi

TASK_DIR="/app/tasks/${TASK}"

if [[ ! -f "$TASK_DIR/prompt.md" ]]; then
  echo "task not found: $TASK" >&2
  exit 2
fi

if [[ -n "${REPO:-}" ]]; then
  if [[ ! "$REPO" =~ ^[A-Za-z0-9][A-Za-z0-9_.-]*/[A-Za-z0-9][A-Za-z0-9_.-]*$ ]]; then
    echo "invalid repository: $REPO" >&2
    exit 2
  fi

  if ! git clone --quiet "https://github.com/${REPO}.git" /workspace/repo; then
    notify "タスク \`${TASK}\` が失敗しました"$'\n\n'"リポジトリ \`${REPO}\` をクローンできませんでした。"
    exit 1
  fi

  cd /workspace/repo
fi

PROMPT="$(cat "$TASK_DIR/prompt.md")"

if [[ -n "${INPUT:-}" ]]; then
  PROMPT+=$'\n\n## 依頼内容\n\n'"$INPUT"
fi

if [[ -f "$TASK_DIR/task.json" ]]; then
  MAX_TURNS="${MAX_TURNS:-$(jq -r '.maxTurns // empty' "$TASK_DIR/task.json")}"
  MAX_BUDGET_USD="${MAX_BUDGET_USD:-$(jq -r '.maxBudgetUsd // empty' "$TASK_DIR/task.json")}"
fi

ARGS=(
  --output-format json
  --max-turns "${MAX_TURNS:-20}"
  --max-budget-usd "${MAX_BUDGET_USD:-1}"
)

if [[ -f "$TASK_DIR/settings.json" ]]; then
  ARGS+=(--settings "$TASK_DIR/settings.json")
fi

set +e
RESULT="$(claude -p "$PROMPT" "${ARGS[@]}")"
STATUS=$?
set -e

echo "$RESULT"

REPORT="$(jq -r '.result // empty' <<<"$RESULT" 2>/dev/null || true)"
IS_ERROR="$(jq -r '.is_error' <<<"$RESULT" 2>/dev/null || true)"

if [[ $STATUS -ne 0 || "$IS_ERROR" != "false" ]]; then
  REASON="$(jq -r '.subtype // empty' <<<"$RESULT" 2>/dev/null || true)"
  notify "タスク \`${TASK}\` が失敗しました（${REASON:-exit ${STATUS}}）"$'\n\n'"${REPORT}"
  if [[ $STATUS -ne 0 ]]; then
    exit "$STATUS"
  fi
  exit 1
fi

notify "$REPORT"
