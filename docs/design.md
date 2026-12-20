# 設計メモ

## 目的

AI エージェントにタスクを自動で実行させる基盤。トリガーで起動し、使い捨てのコンテナでタスクを 1 つ実行して終了する。

## 要件

- Slack・cron・GitHub イベント・手動のいずれからでも起動できる
- 実行環境（パッケージ、ツール、CPU・メモリ、ネットワーク）を自由に変えられる
- タスクを後から足しやすい
- Slack は 1 回完結（依頼すると、結果がスレッドに 1 回返る）
- 動いていない間はコストがかからない

## 方式の比較

| 方式 | 長所 | 短所 |
|---|---|---|
| 常時起動のサーバー | 構成が単純 | 待機中もコストがかかる、サーバー管理が必要 |
| マネージド（Managed Agents、Claude Code の cloud scheduled tasks など） | 自作する量が少ない | 実行環境のカスタマイズに制約がある |
| **トリガー起動 + 使い捨てコンテナ（採用）** | 動いた分だけ課金、毎回クリーンな環境、被害範囲がコンテナ内に閉じる | 起動処理・ログ・認証情報の受け渡しを自作する |

## 全体構成

```
Slack / GitHub Webhook → gateway（Cloud Run サービス）─┐
Cloud Scheduler ───────────────────────────────────────┼→ runner（Cloud Run ジョブ）→ Slack スレッド / PR
手動（gcloud run jobs execute）────────────────────────┘
```

Cloud Run ジョブは HTTP を受けられないので、Webhook は gateway が受けて Cloud Run Admin API（`jobs.run`）でジョブを起動する。

### gateway（Cloud Run サービス）

Webhook を受けて runner を起動するだけのサービス。TypeScript で書く。

1. 署名を検証する
2. 許可したチャンネル・ユーザーからの依頼かを確認する
3. Slack の再送（`x-slack-retry-num` ヘッダー付き）は無視する
4. `jobs.run` を、実行ごとの上書き（`overrides.containerOverrides[].env`）付きで呼ぶ
5. HTTP 200 を返す

- Slack は 3 秒以内に 2xx を返さないと再送する。`jobs.run` はすぐ戻るので、応答の前に呼ぶ
- 応答を返した後は CPU が割り当てられない。応答後に処理を続ける作りにはしない

### runner（Cloud Run ジョブ）

Claude Code を入れた Docker イメージ。入力は環境変数で受け取る。

| 変数 | 内容 |
|---|---|
| `TASK` | `tasks/` 内のタスクのディレクトリ名 |
| `INPUT` | 依頼文（任意） |
| `REPO` | 作業対象の GitHub リポジトリ（任意） |
| `SLACK_CHANNEL` / `SLACK_THREAD_TS` | 結果の投稿先（任意） |
| `MAX_TURNS` / `MAX_BUDGET_USD` | 1 回の実行の上限（任意。既定は 20 ターン、$1） |

エントリーポイントの流れ：

1. `REPO` があれば `git clone --depth 1` する
2. `tasks/$TASK/prompt.md` と `INPUT` からプロンプトを組み立てる
3. `claude -p` を `--output-format json`、`--max-turns`、`--max-budget-usd` 付きで実行する。`tasks/$TASK/settings.json` があれば `--settings` で渡す
4. 結果の JSON を出力する
5. `SLACK_BOT_TOKEN` と `SLACK_CHANNEL` があれば、結果（失敗時は失敗の通知）を Slack に投稿する
6. `is_error` が `false` でなければ 0 以外で終了する

### タスク

タスクは `tasks/` 内のディレクトリ 1 つ。

| ファイル | 内容 |
|---|---|
| `prompt.md` | エージェントへの指示 |
| `settings.json` | Claude Code の設定（任意）。権限やモデルをタスクごとに変える |

`settings.json` の許可リストは、共通の設定（`runner/claude/settings.json`）に追加される。

### 権限モード

`-p` では確認ダイアログに答えられないので、許可する操作を先に決めておく。

| タスクの種類 | 設定 |
|---|---|
| 調査・レポート、定期作業 | `dontAsk`（共通の設定の既定）と許可リスト。リストにない操作は拒否される。`date` のような読み取りだけのコマンドは、リストになくても実行される |
| リポジトリでの開発 | タスクの `settings.json` で `bypassPermissions` にする。任意のコマンドを実行できる |

`bypassPermissions` は root では実行を拒否されるので、イメージは非 root ユーザーで動かす。このモードで被害の範囲を決めるのは、コンテナに渡した認証情報とネットワークになる。

### 設定ファイル

| 種類 | 場所 | 中身 |
|---|---|---|
| ユーザー設定 | イメージ内の `~/.claude/` | `runner/claude/` をコピーする。共通の指示、skills、権限 |
| プロジェクト設定 | 作業ディレクトリの `CLAUDE.md` と `.claude/` | clone した対象リポジトリのもの |

`-p` は対象リポジトリの hooks と `.mcp.json` も実行するので、clone するのは信頼できるリポジトリに限る。

## 認証情報

Secret Manager の 1 つのシークレット（`agent-runner-env-file`、`.env` 形式）に置き、デプロイ時に `--set-env-vars` でジョブに設定する。シークレットの数を増やさないための方式で、値は Cloud Run の設定を閲覧できる人に平文で見える。

| 用途 | 持つ側 | 方式 |
|---|---|---|
| Claude | runner | `CLAUDE_CODE_OAUTH_TOKEN`（サブスクリプション）または `ANTHROPIC_API_KEY`（従量課金）。両方あると API キーが使われる |
| Slack の署名検証 | gateway | signing secret |
| Slack への投稿 | runner | bot token（`chat:write`） |
| GitHub の操作 | runner | GitHub App。実行のたびに短命のトークンを発行し、対象リポジトリだけに絞る |

| サービスアカウント | 権限 |
|---|---|
| gateway | runner ジョブに対する `roles/run.developer`（上書き付きの実行に必要） |
| runner | なし |
| Cloud Build | シークレットの読み取り、ジョブのデプロイ、runner のサービスアカウントに対する `roles/iam.serviceAccountUser` |

## ビルドとデプロイ

main への push で Cloud Build が動き、イメージを Artifact Registry に push して `gcloud run jobs deploy` を実行する。

| 項目 | 値 | 理由 |
|---|---|---|
| リージョン | `us-central1` | Tier 1 料金 |
| CPU / メモリ | 1 vCPU / 2 GiB | ファイルシステムがメモリ上にあるので、clone するぶん多めにする |
| `--max-retries` | `0` | 既定は 3。再実行されると費用と PR・投稿が重複する |
| `--task-timeout` | `30m` | 既定は 10 分、最大 168 時間 |

Claude Code はバージョンを固定して入れ、`DISABLE_AUTOUPDATER=1` を設定する。

## コスト

- ジョブ：vCPU $0.000018/秒、メモリ $0.000002/GiB 秒。1 インスタンスあたり最低 1 分
- 無料枠（毎月）：24 万 vCPU 秒、45 万 GiB 秒。請求先アカウント単位で合算
- 試算：1 vCPU・2 GiB で 10 分のタスクなら、月約 375 回まで無料。超えても 1 回約 $0.013

コストの大部分は Cloud Run ではなく Claude の利用料になる。

## 安全対策

- `--max-turns`、`--max-budget-usd`、ジョブのタイムアウトで 1 回の実行に上限を設ける
- エージェントに渡す権限は最小限にする。main への直接 push はブランチ保護で防ぐ
- Slack の本文はそのままプロンプトに入るので、依頼できるユーザーとチャンネルを gateway で制限する
- 結果の JSON（`total_cost_usd`、`num_turns` を含む）を Cloud Logging に残す

## ディレクトリ構成

```
agent-runner/
├── gateway/                 Webhook の受付（未実装）
├── runner/
│   ├── Dockerfile           実行環境
│   ├── entrypoint.sh        タスクの実行
│   └── claude/              イメージ内の ~/.claude になる
├── tasks/                   タスクごとのプロンプト
├── cloudbuild.yaml          ビルドとデプロイ
└── cleanup-policy.json      古いイメージの削除ルール
```

## 次のステップ

1. Slack アプリを作り、結果が投稿されることを確認する
2. Cloud Scheduler から定期実行する
3. gateway を作り、Slack から起動して結果をスレッドに返す
4. GitHub App を作り、開発タスク（PR 作成）を動かす

## 参考

- [Cloud Run pricing](https://cloud.google.com/run/pricing)
- [Cloud Run：ジョブの実行](https://docs.cloud.google.com/run/docs/execute/jobs)
- [Slack Events API](https://docs.slack.dev/apis/events-api/)
- [Claude Code：ヘッドレス実行](https://code.claude.com/docs/en/headless.md)
- [Claude Code：権限モード](https://code.claude.com/docs/en/permission-modes.md)
- [Agent SDK：ホスティング](https://code.claude.com/docs/en/agent-sdk/hosting.md)
