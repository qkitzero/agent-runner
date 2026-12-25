#!/usr/bin/env bash
set -euo pipefail

GH_TOKEN="${GITHUB_TOKEN:-}"
unset GITHUB_TOKEN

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

fail() {
  echo "$1" >&2
  notify "タスク \`${TASK}\` が失敗しました"$'\n\n'"$1"
  exit 1
}

github() {
  curl -sS \
    -H "Authorization: Bearer ${GH_TOKEN}" \
    -H "Accept: application/vnd.github+json" \
    -H "X-GitHub-Api-Version: 2022-11-28" \
    "$@"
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

REPO="${REPO:-}"
ISSUE="${ISSUE:-}"

if [[ -n "$REPO" && ! "$REPO" =~ ^[A-Za-z0-9][A-Za-z0-9_.-]*/[A-Za-z0-9][A-Za-z0-9_.-]*$ ]]; then
  echo "invalid repository: $REPO" >&2
  exit 2
fi

if [[ -n "$ISSUE" && ! "$ISSUE" =~ ^[0-9]+$ ]]; then
  echo "invalid issue: $ISSUE" >&2
  exit 2
fi

PROMPT="$(cat "$TASK_DIR/prompt.md")"

if [[ -n "${INPUT:-}" ]]; then
  PROMPT+=$'\n\n## 依頼内容\n\n'"$INPUT"
fi

if [[ -n "$REPO" ]]; then
  if [[ -z "$GH_TOKEN" ]]; then
    fail "リポジトリ \`${REPO}\` を使うためのトークンがありません。"
  fi

  GIT_AUTH="Authorization: Basic $(printf 'x-access-token:%s' "$GH_TOKEN" | base64 | tr -d '\n')"

  if ! git -c "http.extraheader=${GIT_AUTH}" clone --quiet --depth 1 \
    "https://github.com/${REPO}.git" /workspace/repo; then
    fail "リポジトリ \`${REPO}\` をクローンできませんでした。"
  fi

  cd /workspace/repo
  BASE_BRANCH="$(git rev-parse --abbrev-ref HEAD)"

  if [[ -n "$ISSUE" ]]; then
    ISSUE_JSON="$(github "https://api.github.com/repos/${REPO}/issues/${ISSUE}" || true)"

    case "$(jq -r '.author_association // empty' <<<"$ISSUE_JSON" 2>/dev/null || true)" in
      OWNER | MEMBER | COLLABORATOR) ;;
      "") fail "イシュー #${ISSUE} を取得できませんでした。" ;;
      *) fail "イシュー #${ISSUE} は、リポジトリの関係者以外が作成したものなので読み込みません。" ;;
    esac

    PROMPT+=$'\n\n'"## イシュー #${ISSUE}"$'\n\n'"$(jq -r '"### \(.title)\n\n\(.body // "")"' <<<"$ISSUE_JSON")"
  fi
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

if [[ -z "$REPO" ]]; then
  notify "$REPORT"
  exit 0
fi

git add -A

if git diff --cached --quiet; then
  notify "$REPORT"
  exit 0
fi

TITLE="$(sed -n '1p' <<<"$REPORT" | sed -E 's/^#+ *//')"
TITLE="${TITLE:0:100}"
BODY="$(tail -n +2 <<<"$REPORT")"

if [[ -z "$TITLE" ]]; then
  TITLE="agent: ${TASK}"
fi

if [[ -n "$ISSUE" ]]; then
  BRANCH="feature/${ISSUE}"
  SUBJECT="${TITLE} (#${ISSUE})"
  BODY+=$'\n\n'"Closes #${ISSUE}"
else
  BRANCH="agent/$(date -u +%Y%m%d-%H%M%S)"
  SUBJECT="$TITLE"
fi

git checkout --quiet -b "$BRANCH"
git -c user.name="agent-runner" -c user.email="agent-runner@users.noreply.github.com" \
  commit --quiet -m "$SUBJECT"

if ! git -c "http.extraheader=${GIT_AUTH}" push --quiet origin "$BRANCH"; then
  fail "ブランチ \`${BRANCH}\` を push できませんでした。同じ名前のブランチがすでにある可能性があります。"$'\n\n'"${REPORT}"
fi

PULL_JSON="$(github -X POST "https://api.github.com/repos/${REPO}/pulls" \
  --data-binary "$(jq -n \
    --arg title "$TITLE" \
    --arg head "$BRANCH" \
    --arg base "$BASE_BRANCH" \
    --arg body "$BODY" \
    '{title: $title, head: $head, base: $base, body: $body}')" || true)"
PULL_URL="$(jq -r '.html_url // empty' <<<"$PULL_JSON" 2>/dev/null || true)"

if [[ -z "$PULL_URL" ]]; then
  fail "ブランチ \`${BRANCH}\` は push しましたが、プルリクエストを作成できませんでした（$(jq -r '.message // "request failed"' <<<"$PULL_JSON" 2>/dev/null || echo "request failed")）。"
fi

echo "pull request: ${PULL_URL}"
notify "${PULL_URL}"$'\n\n'"${REPORT}"
